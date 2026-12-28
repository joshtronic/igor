import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isRecord } from '../json/index.ts';
import { serve, visualAt } from './visual-world.ts';
import { createWorld, provedOf } from './world.ts';

function shotsOf(side: unknown): string[] {
  return (Array.isArray(side) ? side : []).map((shot) =>
    readFileSync(String(shot.file), 'utf8').replace(/:\d+/, ':PORT'),
  );
}

test('proof shoots each page on the head and on the base', async () => {
  const world = createWorld();
  visualAt(
    world,
    [
      '/',
      '/settings',
    ],
    serve,
  );
  const visual = (await provedOf(world)).visual;
  const both = [
    'shot of http://localhost:PORT/',
    'shot of http://localhost:PORT/settings',
  ];
  expect(isRecord(visual) && shotsOf(visual.head)).toEqual(both);
  expect(isRecord(visual) && shotsOf(visual.base)).toEqual(both);
});

test('proof says why it has no pictures', async () => {
  const world = createWorld();
  visualAt(world, [
    '/',
  ]);
  expect((await provedOf(world)).visual).toBe('no run gate in AGENTS.md');
  const quits = createWorld();
  visualAt(
    quits,
    [
      '/',
    ],
    'true',
  );
  expect((await provedOf(quits)).visual).toEqual({
    base: 'the run gate exited before http://localhost:3000 answered',
    head: 'the run gate exited before http://localhost:3000 answered',
  });
  const crashes = createWorld();
  visualAt(
    crashes,
    [
      '/crash',
    ],
    serve,
  );
  expect((await provedOf(crashes)).visual).toEqual({
    base: 'the browser closed its connection',
    head: 'the browser closed its connection',
  });
  expect((await provedOf(createWorld())).visual).toBeUndefined();
});
