import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeChromium, fakeFfmpeg } from '../testing/index.ts';
import { onPort } from './app.ts';
import { within } from './cdp.ts';
import { isAnswering, screenshots, startApp } from './index.ts';

const server =
  'Bun.serve({port: Number(process.env.PORT), fetch: () => new Response("")})';

const serve = `"${process.execPath}" -e '${server}'`;

test('the app starts on a free port and stops with its children', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-app-'));
  const app = await startApp(
    serve,
    dir,
    'http://localhost:3000/',
    join(dir, 'log'),
  );
  expect(app.url).not.toBe('http://localhost:3000/');
  expect(await isAnswering(app.url)).toBe(true);
  app.stop();
  await Bun.sleep(200);
  expect(await isAnswering(app.url, 500)).toBe(false);
});

test('an app that never answers says so; stop twice is fine', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-app-'));
  const app = await startApp(
    'true',
    dir,
    'http://localhost:3000/',
    join(dir, 'log'),
  );
  expect(await isAnswering(app.url, 500)).toBe(false);
  app.stop();
  app.stop();
});

test('each page is loaded and shot through the DevTools protocol', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-shots-'));
  const base = onPort('http://localhost:3000/', 4_567);
  const shots = await screenshots(
    fakeChromium(),
    base,
    [
      '/',
      '/settings',
    ],
    dir,
  );
  expect(shots.map((s) => s.page)).toEqual([
    '/',
    '/settings',
  ]);
  expect(shots.map((s) => readFileSync(s.file, 'utf8'))).toEqual([
    'shot of http://localhost:4567/',
    'shot of http://localhost:4567/settings',
  ]);
});

test('a wait that runs long says what took too long', async () => {
  await expect(
    within(new Promise(() => undefined), 10, 'loading /'),
  ).rejects.toThrow('loading / took over 0.01 s');
});

test('each page is recorded to a GIF when ffmpeg is there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-shots-'));
  const base = onPort('http://localhost:3000/', 4_567);
  const [made] = await screenshots(
    fakeChromium(),
    base,
    [
      '/',
    ],
    dir,
    fakeFfmpeg(),
  );
  expect(readFileSync(String(made?.gif), 'utf8')).toBe('gif of 2 frames');
  const [failed] = await screenshots(
    fakeChromium(),
    base,
    [
      '/',
    ],
    dir,
    'false',
  );
  expect(failed?.gif).toBeUndefined();
});
