import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Cdp } from './cdp.ts';
import { connect, within } from './cdp.ts';

export type Shot = {
  file: string;
  page: string;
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

async function shoot(cdp: Cdp, url: string, file: string): Promise<void> {
  const loaded = cdp.next('Page.loadEventFired');
  await cdp.send('Page.navigate', {
    url,
  });
  await within(loaded, pageMs, `loading ${url}`);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
  });
  writeFileSync(file, Buffer.from(String(shot.data), 'base64'));
}

export async function screenshots(
  bin: string,
  base: string,
  pages: string[],
  outDir: string,
): Promise<Shot[]> {
  const profile = mkdtempSync(join(tmpdir(), 'igor-browser-'));
  const browser = Bun.spawn(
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
    await shoot(cdp, new URL(page, base).href, file);
    shots.push({
      file,
      page,
    });
  }
  cdp.close();
  return shots;
}
