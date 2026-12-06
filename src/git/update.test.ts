import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, mainMoves, scratchRepo, withOrigin } from '../testing/index.ts';
import {
  commitWork,
  conflictsLeft,
  createWorktree,
  updateBranch,
} from './index.ts';

const item = {
  id: 1,
  title: 'Add a dark mode',
};

function branched(): {
  repo: string;
  wt: string;
} {
  const repo = withOrigin(scratchRepo());
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'a');
  git(repo, 'push', '-q', 'origin', 'main');
  const state = mkdtempSync(join(tmpdir(), 'igor-update-'));
  const { path } = createWorktree(repo, state, item, 'origin/main');
  return {
    repo,
    wt: path,
  };
}

function branchChanges(wt: string, text: string): void {
  writeFileSync(join(wt, 'a.txt'), text);
  commitWork(wt, 'branch work');
}

test('a branch that has main already is current', () => {
  const { repo, wt } = branched();
  const head = git(wt, 'rev-parse', 'HEAD');
  expect(updateBranch(repo, wt, 'main', 'chore: merge main')).toEqual({
    state: 'current',
  });
  expect(git(wt, 'rev-parse', 'HEAD')).toBe(head);
});

test('main that moved is merged into the branch', () => {
  const { repo, wt } = branched();
  branchChanges(wt, 'two\n');
  mainMoves(repo, 'b.txt', 'b\n');
  expect(updateBranch(repo, wt, 'main', 'chore: merge main')).toEqual({
    state: 'merged',
  });
  expect(readFileSync(join(wt, 'b.txt'), 'utf8')).toBe('b\n');
  expect(readFileSync(join(wt, 'a.txt'), 'utf8')).toBe('two\n');
  expect(git(wt, 'status', '--porcelain')).toBe('');
});

test('a conflict names its files and leaves the merge for the worker', () => {
  const { repo, wt } = branched();
  branchChanges(wt, 'two\n');
  mainMoves(repo, 'a.txt', 'three\n');
  expect(updateBranch(repo, wt, 'main', 'chore: merge main')).toEqual({
    files: [
      'a.txt',
    ],
    state: 'conflicts',
  });
  expect(readFileSync(join(wt, 'a.txt'), 'utf8')).toContain('<<<<<<<');
  expect(git(wt, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).not.toBe('');
});

test('an origin that cannot be reached is a failure with git output', () => {
  const { repo, wt } = branched();
  git(repo, 'remote', 'set-url', 'origin', join(repo, 'gone.git'));
  const updated = updateBranch(repo, wt, 'main', 'chore: merge main');
  expect(updated.state).toBe('failed');
  expect(JSON.stringify(updated)).toContain('gone.git');
});

test('resolving the markers ends the merge, whatever the worker keeps', () => {
  for (const kept of [
    'two and three\n',
    'two\n',
  ]) {
    const { repo, wt } = branched();
    branchChanges(wt, 'two\n');
    mainMoves(repo, 'a.txt', 'three\n');
    updateBranch(repo, wt, 'main', 'chore: merge main');
    writeFileSync(join(wt, 'a.txt'), kept);
    expect(commitWork(wt, 'resolve').ok).toBe(true);
    expect(git(wt, 'log', '-1', '--format=%p').split(' ')).toHaveLength(2);
    expect(updateBranch(repo, wt, 'main', 'chore: merge main')).toEqual({
      state: 'current',
    });
  }
});

test('files still holding conflict markers are named', () => {
  const { repo, wt } = branched();
  branchChanges(wt, 'two\n');
  expect(conflictsLeft(wt)).toEqual([]);
  mainMoves(repo, 'a.txt', 'three\n');
  mainMoves(repo, 'b.txt', 'b\n');
  updateBranch(repo, wt, 'main', 'chore: merge main');
  expect(conflictsLeft(wt)).toEqual([
    'a.txt',
  ]);
});
