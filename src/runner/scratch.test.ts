import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { removeScratch } from './scratch.ts';

test('an item’s leftover scratch worktrees are removed', () => {
  const repo = scratchRepo();
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-scratch-'));
  const dir = join(stateDir, 'scratch', '1');
  mkdirSync(dir, {
    recursive: true,
  });
  git(repo, 'worktree', 'add', '-q', '--detach', join(dir, '1'));
  removeScratch(repo, stateDir, 1);
  expect(existsSync(dir)).toBe(false);
  expect(git(repo, 'worktree', 'list')).not.toContain(dir);
});
