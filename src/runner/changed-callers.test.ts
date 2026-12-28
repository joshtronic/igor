import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { git } from '../testing/index.ts';
import { builds, createWorld, provedOf } from './world.ts';

function changes(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'cart.py'), 'def total(items):\n    return 2\n');
  return builds(req);
}

test('proof names the callers of each function the build changed', async () => {
  const world = createWorld();
  writeFileSync(
    join(world.repo, 'cart.py'),
    'def total(items):\n    return 1\n',
  );
  writeFileSync(join(world.repo, 'shop.py'), 'print(total([]))\n');
  git(world.repo, 'add', '.');
  git(world.repo, 'commit', '-q', '-m', 'cart');
  git(world.repo, 'push', '-q', 'origin', 'HEAD:main');
  expect(
    (
      await provedOf(world, {
        build: changes,
      })
    ).callers,
  ).toEqual([
    {
      at: [
        'shop.py:1',
      ],
      name: 'total',
    },
  ]);
});
