import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { writtenFiles } from './index.ts';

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
