import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { changedLines, keepOnly } from './index.ts';

test('changed lines count new files and leave lock files out', () => {
  const repo = scratchRepo();
  const base = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(repo, 'new.txt'), 'a\nb\nc\n');
  writeFileSync(join(repo, 'package-lock.json'), 'x\ny\n');
  expect(changedLines(repo, base)).toBe(3);
});

test('keepOnly puts every other changed file back as the base had it', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'old.txt'), 'before\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'old');
  const base = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(repo, 'old.txt'), 'after\n');
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  writeFileSync(join(repo, 'mine.txt'), 'mine\n');
  keepOnly(repo, base, [
    'mine.txt',
  ]);
  expect(readFileSync(join(repo, 'old.txt'), 'utf8')).toBe('before\n');
  expect(existsSync(join(repo, 'new.txt'))).toBe(false);
  expect(existsSync(join(repo, 'mine.txt'))).toBe(true);
});
