import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Cdp } from './cdp.ts';
import { connect, within } from './cdp.ts';
import { startRecording } from './record.ts';

export type Shot = {
  file: string;
  page: string;
  gif?: string;
};

const width = 1_280;

const height = 800;

const pageMs = 30_000;

async function devtoolsUrl(
  stderr: ReadableStream<Uint8Array>,
): Promise<string> {
  let heard = '';
  const decoder = new TextDecoder();
  for await (const chunk of stderr) {
    heard += decoder.decode(chunk);
    const found = /DevTools listening on (ws:\/\/\S+)/.exec(heard)?.[1];
    if (found) {
      return found;
    }
  }
  throw new IgorError('visual', `the browser never listened: ${heard}`);
}

async function pageSocket(browserUrl: string): Promise<string> {
  const { host } = new URL(browserUrl);
  const list = `http://${host}/json/list`;
  const listed = parseJson(await (await fetch(list)).text(), list);
  const page = (Array.isArray(listed) ? listed : []).find(
    (target) => isRecord(target) && target.type === 'page',
  );
  return isRecord(page) ? String(page.webSocketDebuggerUrl) : '';
}

async function shoot(
  cdp: Cdp,
  url: string,
  file: string,
  ffmpeg?: string,
): Promise<string | undefined> {
  const recording =
    ffmpeg === undefined
      ? undefined
      : await startRecording(cdp, ffmpeg, file.replace(/\.png$/, '.gif'));
  await Promise.all([
    within(cdp.next('Page.loadEventFired'), pageMs, `loading ${url}`),
    cdp.send('Page.navigate', {
      url,
    }),
  ]);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
  });
  writeFileSync(file, Buffer.from(String(shot.data), 'base64'));
  return recording?.stop();
}

function launched(
  bin: string,
  profile: string,
): Bun.Subprocess<'ignore', 'ignore', 'pipe'> {
  return Bun.spawn(
    [
      bin,
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    {
      stderr: 'pipe',
      stdout: 'ignore',
    },
  );
}

export async function screenshots(
  bin: string,
  base: string,
  pages: string[],
  outDir: string,
  ffmpeg?: string,
): Promise<Shot[]> {
  const profile = mkdtempSync(join(tmpdir(), 'igor-browser-'));
  const browser = launched(bin, profile);
  using cleanup = new DisposableStack();
  cleanup.defer(() => {
    browser.kill();
    rmSync(profile, {
      force: true,
      recursive: true,
    });
  });
  const listening = devtoolsUrl(browser.stderr);
  const cdp = await connect(
    await pageSocket(await within(listening, pageMs, 'starting the browser')),
  );
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    height,
    width,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const shots: Shot[] = [];
  for (const [index, page] of pages.entries()) {
    const file = join(outDir, `${index + 1}.png`);
    const gif = await shoot(cdp, new URL(page, base).href, file, ffmpeg);
    shots.push({
      file,
      page,
      ...(gif === undefined
        ? {}
        : {
            gif,
          }),
    });
  }
  cdp.close();
  return shots;
}
