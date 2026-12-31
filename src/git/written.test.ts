import { expect, test } from 'bun:test';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { commitWork } from './index.ts';

test('commitWork commits everything in a worktree', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  expect(commitWork(repo, 'igor: #1 dark mode').ok).toBe(true);
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('igor: #1 dark mode');
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('commitWork with nothing to commit commits nothing, and is fine', () => {
  const repo = scratchRepo();
  const before = git(repo, 'rev-parse', 'HEAD');
  expect(commitWork(repo, 'nothing').ok).toBe(true);
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
});

test('commitWork ignores repo-wide signing for unattended commits', () => {
  const repo = scratchRepo();
  git(repo, 'config', 'commit.gpgsign', 'true');
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  expect(commitWork(repo, 'igor: #1 dark mode').ok).toBe(true);
});

test("commitWork runs the repo's hooks and reports a failing one", () => {
  const repo = scratchRepo();
  const hook = join(repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho no secrets please >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const before = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  const done = commitWork(repo, 'igor: #1 dark mode');
  expect(done.ok).toBe(false);
  expect(done.out).toContain('no secrets please');
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
});
