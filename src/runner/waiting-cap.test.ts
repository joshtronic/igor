import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createItem, move } from '../item/index.ts';
import { readConfig } from '../project/index.ts';
import type { World } from './world.ts';
import { createWorld, started, step, toReview, workflow } from './world.ts';

function capAt(world: World, cap: unknown): void {
  const file = join(world.repo, '.igor', 'config.json');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '"workflow":',
      `"waitingCap": ${JSON.stringify(cap)},\n  "workflow":`,
    ),
  );
}

async function oneWaiting(world: World): Promise<number> {
  capAt(world, 1);
  await toReview(world);
  expect(step(world)).toBe('review');
  const next = createItem(world.store, 1, 'A light mode');
  started(world, next);
  return next;
}

test('at the cap, a project starts no new builds', async () => {
  const world = createWorld();
  const next = await oneWaiting(world);
  expect(await world.work()).toBeNull();
  expect(world.seen.at(-1)?.step).not.toBe('build');
  move(world.store, workflow, world.itemId, 'approve');
  await world.work();
  await world.work();
  expect(world.seen.at(-1)?.context).toContain(`Item #${next}`);
});

test('the cap defaults to 10 and must be a whole number above 0', () => {
  const world = createWorld();
  expect(readConfig(world.repo).waitingCap).toBe(10);
  capAt(world, 0);
  expect(() => readConfig(world.repo)).toThrow(/bad waitingCap/);
});
