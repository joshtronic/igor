import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { diffSize } from './evidence-diff.ts';

function sideBranch(dir: string, name: string): void {
  git(dir, 'switch', '-q', '-c', name, 'main');
  writeFileSync(join(dir, `${name}.txt`), `${name}\n`);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', `feat: ${name}`);
  git(dir, 'switch', '-q', 'feature');
  git(dir, 'merge', '-q', '--no-ff', '-m', `Merge ${name}`, name);
}

function featureRepo(): string {
  const dir = scratchRepo();
  git(dir, 'branch', 'feature');
  sideBranch(dir, 'one');
  sideBranch(dir, 'two');
  return dir;
}

test('a branch made only of merges says so in its size row', () => {
  expect(diffSize(featureRepo(), 'main')).toBe(
    '📏 2 files changed, +2 −0 (0 test files), all through 2 merged PRs',
  );
});

test('a branch with a direct commit gets the plain size row', () => {
  const dir = featureRepo();
  writeFileSync(join(dir, 'direct.txt'), 'direct\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'feat: direct');
  expect(diffSize(dir, 'main')).toBe(
    '📏 3 files changed, +3 −0 (0 test files)',
  );
});
