import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, resume, shelve } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem, restoreItem } from './index.ts';
import type { World } from './world.ts';
import {
  happy,
  ok,
  step,
  toBuild,
  toReview,
  workflow as w,
  createWorld as world,
} from './world.ts';

function deps(x: World): Parameters<typeof restoreItem>[0] {
  return {
    ghBin: x.gh.bin,
    stateDir: x.stateDir,
    store: x.store,
  };
}

function abandon(x: World, deleteBranch = false): string {
  return abandonItem(deps(x), x.itemId, 'not now', deleteBranch);
}

function reopens(x: World): string[][] {
  return x.gh
    .calls()
    .filter((c) => c.args[1] === 'reopen')
    .map((c) => c.args);
}

test('restoring puts the item back where it was, PR reopened', async () => {
  const x = world();
  await toReview(x);
  abandon(x);
  expect(itemState(x.store, w, x.itemId).restoresAt).toBe('review');
  expect(restoreItem(deps(x), x.itemId)).toBe('#1 restored at review');
  expect(reopens(x)).toEqual([
    [
      'pr',
      'reopen',
      '1',
    ],
  ]);
  const item = itemState(x.store, w, x.itemId);
  expect(item.abandoned).toBeNull();
  expect(item.with?.type).toBe('operator');
  const worktree = join(x.stateDir, 'worktrees', '1');
  expect(readFileSync(join(worktree, 'feature.txt'), 'utf8')).toBe('dark\n');
});

test('with its branch deleted, a restored item restarts at build', async () => {
  const x = world();
  await toReview(x);
  abandon(x, true);
  expect(itemState(x.store, w, x.itemId).restoresAt).toBe('build');
  expect(restoreItem(deps(x), x.itemId)).toBe(
    '#1 restored at build; the branch was gone, so it restarts at build',
  );
  expect(reopens(x)).toEqual([]);
  expect(step(x)).toBe('build');
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toBeDefined();
  expect((await x.work())?.outcome).toBe('success');
});

test('an item abandoned before any push comes back as it was', async () => {
  const x = world();
  await x.work();
  abandon(x, true);
  expect(restoreItem(deps(x), x.itemId)).toBe('#1 restored at approve');
});

test('restoring checks origin, not what abandoning saw', async () => {
  const x = world();
  await toReview(x);
  abandon(x);
  git(x.repo, 'push', '-q', 'origin', '--delete', 'igor/1-add-a-dark-mode');
  expect(restoreItem(deps(x), x.itemId)).toEndWith('restarts at build');
});

test('a PR that will not reopen leaves the item abandoned', async () => {
  const x = world();
  await toReview(x);
  abandon(x);
  x.gh.reply('pr reopen', 'HTTP 422: cannot reopen', 1);
  expect(() => restoreItem(deps(x), x.itemId)).toThrow('cannot reopen');
  expect(itemState(x.store, w, x.itemId).abandoned).toBe('not now');
});

test('only an abandoned item can be restored', async () => {
  const x = world();
  await x.work();
  expect(() => restoreItem(deps(x), x.itemId)).toThrow(
    'item #1 is not abandoned',
  );
});

test('Igor does not work a shelved item until it is resumed', async () => {
  const x = world();
  await toBuild(x);
  shelve(x.store, w, x.itemId, 'later');
  expect(await x.work()).toBeNull();
  resume(x.store, w, x.itemId);
  expect((await x.work())?.outcome).toBe('success');
});

test('a run that ends after shelving still moves the item', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    ...happy,
    build: (req) => {
      shelve(x.store, w, x.itemId, 'later');
      return happy.build?.(req) ?? ok({})(req);
    },
  });
  const item = itemState(x.store, w, x.itemId);
  expect(item.shelved).toBe('later');
  expect(item.step).toBe('gates');
  expect(await x.work()).toBeNull();
});
