import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mainMoves } from '../testing/index.ts';
import { createWorld, toBuild } from './world.ts';

test('a build starts from the base as origin has it now', async () => {
  const world = createWorld();
  mainMoves(world.repo, 'other.txt', 'other\n');
  await toBuild(world);
  await world.work();
  const cwd = world.seen.at(-1)?.cwd ?? '';
  expect(existsSync(join(cwd, 'other.txt'))).toBe(true);
});
