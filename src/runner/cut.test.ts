import { expect, test } from 'bun:test';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { childrenOf } from '../item/index.ts';
import { git, slicingWorktree } from '../testing/index.ts';
import type { Cut } from './index.ts';
import { cutSlice } from './index.ts';
import type { World } from './world.ts';
import { workflow as w, createWorld as world } from './world.ts';

function slicing(x: World): string {
  return slicingWorktree(x.repo, x.stateDir, x.itemId);
}

function cut(x: World, dir: string, title: string): Cut {
  return cutSlice(
    {
      w,
      cwd: dir,
      parent: x.itemId,
      store: x.store,
    },
    title,
    `${title}, in full.`,
  );
}

test('igor cut commits the slice and makes a child at gates', () => {
  const x = world();
  const dir = slicing(x);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  expect(cut(x, dir, 'feat: slice one').message).toBe(
    'Cut slice 1: feat: slice one (item #2).',
  );
  const [child] = childrenOf(x.store, w, x.itemId);
  expect(child?.step).toBe('gates');
  expect(child?.family).toEqual({
    base: 'igor/1-add-a-dark-mode-feature',
    branch: 'igor/1-add-a-dark-mode-1',
    merges: [],
    parent: x.itemId,
    slice: 1,
  });
  expect(git(x.repo, 'rev-parse', 'igor/1-add-a-dark-mode-1')).toBe(
    git(dir, 'rev-parse', 'HEAD'),
  );
});

test('the second cut is based on the first slice', () => {
  const x = world();
  const dir = slicing(x);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  cut(x, dir, 'feat: slice one');
  writeFileSync(join(dir, 'two.txt'), 'two\n');
  cut(x, dir, 'feat: slice two');
  const second = childrenOf(x.store, w, x.itemId)[1];
  expect(second?.family?.base).toBe('igor/1-add-a-dark-mode-1');
  expect(second?.family?.slice).toBe(2);
});

test('a cut the commit hooks refuse keeps the work and says why', () => {
  const x = world();
  const dir = slicing(x);
  const hook = join(x.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "tests fail" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  const done = cut(x, dir, 'feat: slice one');
  expect(done.ok).toBe(false);
  expect(done.message).toContain('The commit hooks refused this slice');
  expect(done.message).toContain('tests fail');
  expect(childrenOf(x.store, w, x.itemId)).toEqual([]);
  expect(existsSync(join(dir, 'one.txt'))).toBe(true);
});

test('a cut with nothing new says so', () => {
  const x = world();
  const done = cut(x, slicing(x), 'feat: nothing');
  expect(done).toEqual({
    message: 'Nothing to cut: no changes since the last slice.',
    ok: false,
  });
});
