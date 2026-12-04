import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { removeScratch } from './index.ts';
import { scratchOf, spec, step, toBuild, w, world } from './world.ts';

test('the shape run works in a scratch worktree; then approve', async () => {
  const x = world();
  expect(await x.work()).toEqual({
    itemId: x.itemId,
    outcome: 'success',
    step: 'shape',
  });
  expect(step(x)).toBe('approve');
  expect(x.seen[0]?.cwd).toBe(join(x.stateDir, 'scratch', '1', '1'));
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(spec);
  expect(existsSync(join(x.stateDir, 'worktrees', '1'))).toBe(false);
});

test('after approval, three runs build, gate and prove it', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  await x.work();
  await x.work();
  expect(step(x)).toBe('review');
  expect(x.seen[1]?.cwd).toBe(join(x.stateDir, 'worktrees', '1'));
  expect(itemState(x.store, w, x.itemId).artifacts.proof).toMatchObject({
    added: 1,
    files: 1,
    gatesPassed: true,
    tier: 'low',
  });
});

test('scratch worktrees last until the item ships, then go', async () => {
  const x = world();
  await toBuild(x);
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  expect(scratchOf(x)).toEqual([
    '1',
  ]);
  move(x.store, w, x.itemId, 'approve');
  await x.work();
  expect(step(x)).toBe('done');
  expect(scratchOf(x)).toEqual([]);
  expect(git(x.repo, 'show', 'main:feature.txt')).toBe('dark');
});

test('a path outside the scratch folder is never removed', () => {
  const x = world();
  expect(() => removeScratch(x.repo, x.stateDir, x.repo)).toThrow('not under');
  expect(existsSync(x.repo)).toBe(true);
});
