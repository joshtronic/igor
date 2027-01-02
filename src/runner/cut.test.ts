import { expect, test } from 'bun:test';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { childrenOf } from '../item/index.ts';
import { buildWorktree, git } from '../testing/index.ts';
import type { Cut } from './index.ts';
import { cutSlice } from './index.ts';
import type { World } from './world.ts';
import { createWorld, workflow } from './world.ts';

function slicing(world: World): string {
  return buildWorktree(world.repo, world.stateDir, world.itemId);
}

function cut(world: World, dir: string, summary: string): Cut {
  return cutSlice(
    {
      workflow,
      base: 'main',
      cwd: dir,
      parent: world.itemId,
      store: world.store,
    },
    summary,
  );
}

test('igor cut commits the slice and makes a child at gates', () => {
  const world = createWorld();
  const dir = slicing(world);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  expect(cut(world, dir, 'The first part.').message).toBe(
    'Cut slice 1: build: Slice 1 of item #1 (item #2).',
  );
  expect(git(dir, 'log', '-1', '--format=%s')).toBe(
    'build: Slice 1 of item #1',
  );
  const [child] = childrenOf(world.store, workflow, world.itemId);
  expect(child?.step).toBe('gates');
  expect(child?.family).toEqual({
    base: 'igor/1-add-a-dark-mode-feature',
    branch: 'igor/1-add-a-dark-mode-1',
    merges: [],
    parent: world.itemId,
    slice: 1,
  });
  expect(git(world.repo, 'rev-parse', 'igor/1-add-a-dark-mode-1')).toBe(
    git(dir, 'rev-parse', 'HEAD'),
  );
});

test('the first cut pushes the feature branch from the base', () => {
  const world = createWorld();
  const dir = slicing(world);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  cut(world, dir, 'The first part.');
  const pushed = git(
    world.repo,
    'ls-remote',
    'origin',
    'refs/heads/igor/1-add-a-dark-mode-feature',
  );
  expect(pushed.split('\t')[0]).toBe(git(world.repo, 'rev-parse', 'main'));
});

test('the second cut is based on the first slice', () => {
  const world = createWorld();
  const dir = slicing(world);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  cut(world, dir, 'The first part.');
  writeFileSync(join(dir, 'two.txt'), 'two\n');
  cut(world, dir, 'The second part.');
  const second = childrenOf(world.store, workflow, world.itemId)[1];
  expect(second?.family?.base).toBe('igor/1-add-a-dark-mode-1');
  expect(second?.family?.slice).toBe(2);
});

test('a cut the commit hooks refuse keeps the work and says why', () => {
  const world = createWorld();
  const dir = slicing(world);
  const hook = join(world.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "tests fail" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  const done = cut(world, dir, 'The first part.');
  expect(done.ok).toBe(false);
  expect(done.message).toContain('The commit hooks refused this slice');
  expect(done.message).toContain('tests fail');
  expect(childrenOf(world.store, workflow, world.itemId)).toEqual([]);
  expect(existsSync(join(dir, 'one.txt'))).toBe(true);
});

test('a cut with nothing new says so', () => {
  const world = createWorld();
  const done = cut(world, slicing(world), 'Nothing new.');
  expect(done).toEqual({
    message: 'Nothing to cut: no changes since the last slice.',
    ok: false,
  });
});

test("a cut that changes the project's rules is refused", () => {
  const world = createWorld();
  const dir = slicing(world);
  writeFileSync(join(dir, 'AGENTS.md'), '# Gates\n');
  const done = cut(world, dir, 'feat: slice one');
  expect(done.ok).toBe(false);
  expect(done.message).toContain("Builds can't change the project's rules");
  expect(done.message).toContain('AGENTS.md');
  expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true);
  expect(childrenOf(world.store, workflow, world.itemId)).toEqual([]);
});
