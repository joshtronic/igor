import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../json/index.ts';
import { writeAgents } from '../testing/index.ts';
import type { World } from './world.ts';
import { createWorld, provedOf } from './world.ts';

const server =
  'Bun.serve({port: Number(process.env.PORT), fetch: () => new Response("")})';

const serve = `"${process.execPath}" -e '${server}'`;

function visualAt(world: World, pages: string[], run?: string): void {
  writeAgents(world.repo, [
    'tests: true',
    ...(run === undefined
      ? []
      : [
          `run: ${run}`,
        ]),
  ]);
  const file = join(world.repo, '.igor', 'config.json');
  const visual = JSON.stringify({
    pages,
    url: 'http://localhost:3000',
  });
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '"workflow":',
      `"visual": ${visual},\n  "workflow":`,
    ),
  );
}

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
