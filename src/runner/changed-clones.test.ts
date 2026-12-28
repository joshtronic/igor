import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { git } from '../testing/index.ts';
import { builds, createWorld, provedOf } from './world.ts';

const block = Array.from(
  {
    length: 12,
  },
  (_, i) => `total = total + price[${i}] * count;`,
).join('\n');

function copies(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'copy.py'), `${block}\n`);
  return builds(req);
}

test('proof names the code the build copied from the repo', async () => {
  const world = createWorld();
  writeFileSync(join(world.repo, 'old.py'), `${block}\n`);
  git(world.repo, 'add', 'old.py');
  git(world.repo, 'commit', '-q', '-m', 'old');
  git(world.repo, 'push', '-q', 'origin', 'HEAD:main');
  expect(
    (
      await provedOf(world, {
        build: copies,
      })
    ).clones,
  ).toEqual([
    {
      at: 'copy.py:1',
      from: 'old.py:1',
    },
  ]);
});
