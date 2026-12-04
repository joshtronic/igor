import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { didCommit, writtenFiles } from './index.ts';

test('writtenFiles lists new, changed and ignored files', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, '.gitignore'), '.superpowers/\n');
  writeFileSync(join(repo, 'kept.md'), 'old\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  writeFileSync(join(repo, 'kept.md'), 'new\n');
  mkdirSync(join(repo, '.superpowers', 'docs'), {
    recursive: true,
  });
  writeFileSync(join(repo, '.superpowers', 'docs', 'plan.md'), 'plan\n');
  writeFileSync(join(repo, 'notes.txt'), 'notes\n');
  expect(writtenFiles(repo)).toEqual([
    '.superpowers/docs/plan.md',
    'kept.md',
    'notes.txt',
  ]);
});

test('writtenFiles is empty for a clean worktree', () => {
  expect(writtenFiles(scratchRepo())).toEqual([]);
});

test('didCommit commits everything in a worktree, hooks skipped', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  expect(didCommit(repo, 'igor: #1 dark mode')).toBe(true);
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('igor: #1 dark mode');
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('didCommit with nothing to commit commits nothing', () => {
  const repo = scratchRepo();
  const before = git(repo, 'rev-parse', 'HEAD');
  expect(didCommit(repo, 'nothing')).toBe(false);
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
});
