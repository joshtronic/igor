import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isAnswering, startApp } from './app.ts';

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
