import { expect, test } from 'bun:test';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem } from './index.ts';
import type { World } from './world.ts';
import {
  createWorld,
  happy,
  leftovers,
  ok,
  step,
  toBuild,
  toReview,
  workflow,
} from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

function abandon(world: World, reason: string, deleteBranch = false): string {
  return abandonItem(
    {
      ghBin: world.gh.bin,
      stateDir: world.stateDir,
      store: world.store,
    },
    world.itemId,
    reason,
    deleteBranch,
  );
}

function closes(world: World): string[][] {
  return world.gh
    .calls()
    .filter((c) => c.args[1] === 'close')
    .map((c) => c.args);
}

function onOrigin(world: World): string {
  return git(world.repo, 'ls-remote', 'origin', `refs/heads/${branch}`);
}

test('abandoning closes the PR with the reason and cleans up', async () => {
  const world = createWorld();
  await toReview(world);
  expect(abandon(world, 'too big')).toBe(
    '#1 abandoned; the branch stays on origin',
  );
  expect(closes(world)).toEqual([
    [
      'pr',
      'close',
      '1',
      '--comment',
      'Abandoned by the operator: too big',
    ],
  ]);
  const item = itemState(world.store, workflow, world.itemId);
  expect(item.abandoned).toBe('too big');
  expect(item.with).toBeNull();
  expect(item.step).toBe('review');
  expect(leftovers(world)).toEqual([]);
  expect(onOrigin(world)).toContain(branch);
});

test('asked to, abandoning deletes the branch on origin', async () => {
  const world = createWorld();
  await toReview(world);
  expect(abandon(world, 'too big', true)).toBe('#1 abandoned; branch deleted');
  expect(onOrigin(world)).toBe('');
});

test('an item with no PR is abandoned without closing one', async () => {
  const world = createWorld();
  await world.work();
  expect(abandon(world, 'not now', true)).toBe('#1 abandoned');
  expect(closes(world)).toEqual([]);
  expect(itemState(world.store, workflow, world.itemId).abandoned).toBe(
    'not now',
  );
});

test('a PR that will not close leaves the item as it was', async () => {
  const world = createWorld();
  await toReview(world);
  world.gh.reply('pr close', 'HTTP 403: forbidden', 1);
  expect(() => abandon(world, 'too big')).toThrow('HTTP 403: forbidden');
  expect(itemState(world.store, workflow, world.itemId).abandoned).toBeNull();
  expect(existsSync(join(world.stateDir, 'worktrees', '1'))).toBe(true);
});

test('Igor does not work an abandoned item', async () => {
  const world = createWorld();
  await toBuild(world);
  abandon(world, 'changed my mind');
  expect(await world.work()).toBeNull();
});

test('a build that ends after the item is abandoned is dropped', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    ...happy,
    build: (req) => {
      abandon(world, 'changed my mind');
      return ok({
        commit: 'feat: add a dark mode toggle',
        pushbacks: [],
        summary: 'Added the toggle.',
      })(req);
    },
  });
  const item = itemState(world.store, workflow, world.itemId);
  expect(item.abandoned).toBe('changed my mind');
  expect(item.artifacts.build).toBeUndefined();
  expect(step(world)).toBe('build');
});

test('abandoning needs a reason, and only once', async () => {
  const world = createWorld();
  await world.work();
  expect(() => abandon(world, '  ')).toThrow('abandoning needs a reason');
  abandon(world, 'not now');
  expect(() => abandon(world, 'again')).toThrow('item #1 is abandoned');
  expect(() => move(world.store, workflow, world.itemId, 'approve')).toThrow(
    'item #1 is abandoned',
  );
});

test('a done item cannot be abandoned', async () => {
  const world = createWorld();
  await toReview(world);
  move(world.store, workflow, world.itemId, 'approve');
  await world.work();
  expect(() => abandon(world, 'too late')).toThrow('item #1 is done');
});

test('a gh that cannot list PRs leaves the item as it was', async () => {
  const world = createWorld();
  await toReview(world);
  world.gh.reply('pr list', 'HTTP 502: bad gateway', 1);
  expect(() => abandon(world, 'too big')).toThrow('HTTP 502: bad gateway');
  expect(itemState(world.store, workflow, world.itemId).abandoned).toBeNull();
});

test('a PR closed on GitHub already needs no closing', async () => {
  const world = createWorld();
  await toReview(world);
  world.gh.reply('pr list', '[]');
  expect(abandon(world, 'too big')).toBe(
    '#1 abandoned; the branch stays on origin',
  );
  expect(closes(world)).toEqual([]);
});

test('a branch origin will not delete is still abandoned', async () => {
  const world = createWorld();
  await toReview(world);
  const origin = git(world.repo, 'remote', 'get-url', 'origin');
  const file = join(origin, 'hooks', 'pre-receive');
  writeFileSync(file, '#!/bin/sh\necho protected >&2\nexit 1\n');
  chmodSync(file, 0o755);
  const said = abandon(world, 'too big', true);
  expect(said).toStartWith('#1 abandoned; the branch is still on origin: ');
  expect(said).toContain('protected');
  expect(itemState(world.store, workflow, world.itemId).abandoned).toBe(
    'too big',
  );
});
