import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeChromium } from '../testing/index.ts';
import { onPort } from './app.ts';
import { within } from './cdp.ts';
import { screenshots } from './index.ts';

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
