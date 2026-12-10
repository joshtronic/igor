import { expect, test } from 'bun:test';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem } from './index.ts';
import type { World } from './world.ts';
import {
  happy,
  leftovers,
  ok,
  step,
  toBuild,
  toReview,
  workflow as w,
  createWorld as world,
} from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

function abandon(x: World, reason: string, deleteBranch = false): string {
  return abandonItem(
    {
      ghBin: x.gh.bin,
      stateDir: x.stateDir,
      store: x.store,
    },
    x.itemId,
    reason,
    deleteBranch,
  );
}

function closes(x: World): string[][] {
  return x.gh
    .calls()
    .filter((c) => c.args[1] === 'close')
    .map((c) => c.args);
}

function onOrigin(x: World): string {
  return git(x.repo, 'ls-remote', 'origin', `refs/heads/${branch}`);
}

test('abandoning closes the PR with the reason and cleans up', async () => {
  const x = world();
  await toReview(x);
  expect(abandon(x, 'too big')).toBe(
    '#1 abandoned; the branch stays on origin',
  );
  expect(closes(x)).toEqual([
    [
      'pr',
      'close',
      '1',
      '--comment',
      'Abandoned by the operator: too big',
    ],
  ]);
  const item = itemState(x.store, w, x.itemId);
  expect(item.abandoned).toBe('too big');
  expect(item.with).toBeNull();
  expect(item.step).toBe('review');
  expect(leftovers(x)).toEqual([]);
  expect(onOrigin(x)).toContain(branch);
});

test('asked to, abandoning deletes the branch on origin', async () => {
  const x = world();
  await toReview(x);
  expect(abandon(x, 'too big', true)).toBe('#1 abandoned; branch deleted');
  expect(onOrigin(x)).toBe('');
});

test('an item with no PR is abandoned without closing one', async () => {
  const x = world();
  await x.work();
  expect(abandon(x, 'not now', true)).toBe('#1 abandoned');
  expect(closes(x)).toEqual([]);
  expect(itemState(x.store, w, x.itemId).abandoned).toBe('not now');
});

test('a PR that will not close leaves the item as it was', async () => {
  const x = world();
  await toReview(x);
  x.gh.reply('pr close', 'HTTP 403: forbidden', 1);
  expect(() => abandon(x, 'too big')).toThrow('HTTP 403: forbidden');
  expect(itemState(x.store, w, x.itemId).abandoned).toBeNull();
  expect(existsSync(join(x.stateDir, 'worktrees', '1'))).toBe(true);
});

test('Igor does not work an abandoned item', async () => {
  const x = world();
  await toBuild(x);
  abandon(x, 'changed my mind');
  expect(await x.work()).toBeNull();
});

test('a build that ends after the item is abandoned is dropped', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    ...happy,
    build: (req) => {
      abandon(x, 'changed my mind');
      return ok({
        commit: 'feat: add a dark mode toggle',
        pushbacks: [],
        summary: 'Added the toggle.',
      })(req);
    },
  });
  const item = itemState(x.store, w, x.itemId);
  expect(item.abandoned).toBe('changed my mind');
  expect(item.artifacts.build).toBeUndefined();
  expect(step(x)).toBe('build');
});

test('abandoning needs a reason, and only once', async () => {
  const x = world();
  await x.work();
  expect(() => abandon(x, '  ')).toThrow('abandoning needs a reason');
  abandon(x, 'not now');
  expect(() => abandon(x, 'again')).toThrow('item #1 is abandoned');
  expect(() => move(x.store, w, x.itemId, 'approve')).toThrow(
    'item #1 is abandoned',
  );
});

test('a done item cannot be abandoned', async () => {
  const x = world();
  await toReview(x);
  move(x.store, w, x.itemId, 'approve');
  await x.work();
  expect(() => abandon(x, 'too late')).toThrow('item #1 is done');
});

test('a gh that cannot list PRs leaves the item as it was', async () => {
  const x = world();
  await toReview(x);
  x.gh.reply('pr list', 'HTTP 502: bad gateway', 1);
  expect(() => abandon(x, 'too big')).toThrow('HTTP 502: bad gateway');
  expect(itemState(x.store, w, x.itemId).abandoned).toBeNull();
});

test('a PR closed on GitHub already needs no closing', async () => {
  const x = world();
  await toReview(x);
  x.gh.reply('pr list', '[]');
  expect(abandon(x, 'too big')).toBe(
    '#1 abandoned; the branch stays on origin',
  );
  expect(closes(x)).toEqual([]);
});

test('a branch origin will not delete is still abandoned', async () => {
  const x = world();
  await toReview(x);
  const origin = git(x.repo, 'remote', 'get-url', 'origin');
  const file = join(origin, 'hooks', 'pre-receive');
  writeFileSync(file, '#!/bin/sh\necho protected >&2\nexit 1\n');
  chmodSync(file, 0o755);
  const said = abandon(x, 'too big', true);
  expect(said).toStartWith('#1 abandoned; the branch is still on origin: ');
  expect(said).toContain('protected');
  expect(itemState(x.store, w, x.itemId).abandoned).toBe('too big');
});
