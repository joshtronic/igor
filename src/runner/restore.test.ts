import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, resume, shelve } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem, restoreItem } from './index.ts';
import type { World } from './world.ts';
import {
  createWorld,
  happy,
  ok,
  specced,
  step,
  toBuild,
  toReview,
  workflow,
} from './world.ts';

function deps(world: World): Parameters<typeof restoreItem>[0] {
  return {
    ghBin: world.gh.bin,
    stateDir: world.stateDir,
    store: world.store,
  };
}

function abandon(world: World, deleteBranch = false): string {
  return abandonItem(deps(world), world.itemId, 'not now', deleteBranch);
}

function reopens(world: World): string[][] {
  return world.gh
    .calls()
    .filter((c) => c.args[1] === 'reopen')
    .map((c) => c.args);
}

test('restoring puts the item back where it was, PR reopened', async () => {
  const world = createWorld();
  await toReview(world);
  abandon(world);
  expect(itemState(world.store, workflow, world.itemId).restoresAt).toBe(
    'review',
  );
  expect(restoreItem(deps(world), world.itemId)).toBe('#1 restored at review');
  expect(reopens(world)).toEqual([
    [
      'pr',
      'reopen',
      '1',
    ],
  ]);
  const item = itemState(world.store, workflow, world.itemId);
  expect(item.abandoned).toBeNull();
  expect(item.with?.type).toBe('operator');
  const worktree = join(world.stateDir, 'worktrees', '1');
  expect(readFileSync(join(worktree, 'feature.txt'), 'utf8')).toBe('dark\n');
});

test('with its branch deleted, a restored item restarts at build', async () => {
  const world = createWorld();
  await toReview(world);
  abandon(world, true);
  expect(itemState(world.store, workflow, world.itemId).restoresAt).toBe(
    'build',
  );
  expect(restoreItem(deps(world), world.itemId)).toBe(
    '#1 restored at build; the branch was gone, so it restarts at build',
  );
  expect(reopens(world)).toEqual([]);
  expect(step(world)).toBe('build');
  expect(
    itemState(world.store, workflow, world.itemId).artifacts.spec,
  ).toBeDefined();
  expect((await world.work())?.outcome).toBe('success');
});

test('an item abandoned before any push comes back as it was', async () => {
  const world = createWorld();
  specced(world);
  abandon(world, true);
  expect(restoreItem(deps(world), world.itemId)).toBe('#1 restored at approve');
});

test('restoring checks origin, not what abandoning saw', async () => {
  const world = createWorld();
  await toReview(world);
  abandon(world);
  git(world.repo, 'push', '-q', 'origin', '--delete', 'igor/1-add-a-dark-mode');
  expect(restoreItem(deps(world), world.itemId)).toEndWith('restarts at build');
});

test('a PR that will not reopen leaves the item abandoned', async () => {
  const world = createWorld();
  await toReview(world);
  abandon(world);
  world.gh.reply('pr reopen', 'HTTP 422: cannot reopen', 1);
  expect(() => restoreItem(deps(world), world.itemId)).toThrow('cannot reopen');
  expect(itemState(world.store, workflow, world.itemId).abandoned).toBe(
    'not now',
  );
});

test('only an abandoned item can be restored', async () => {
  const world = createWorld();
  await world.work();
  expect(() => restoreItem(deps(world), world.itemId)).toThrow(
    'item #1 is not abandoned',
  );
});

test('Igor does not work a shelved item until it is resumed', async () => {
  const world = createWorld();
  await toBuild(world);
  shelve(world.store, workflow, world.itemId, 'later');
  expect(await world.work()).toBeNull();
  resume(world.store, workflow, world.itemId);
  expect((await world.work())?.outcome).toBe('success');
});

test('a run that ends after shelving still moves the item', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    ...happy,
    build: (req) => {
      shelve(world.store, workflow, world.itemId, 'later');
      return happy.build?.(req) ?? ok({})(req);
    },
  });
  const item = itemState(world.store, workflow, world.itemId);
  expect(item.shelved).toBe('later');
  expect(item.step).toBe('gates');
  expect(await world.work()).toBeNull();
});
