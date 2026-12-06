import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { commitWork, createWorktree, diffStat } from './index.ts';

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-state-'));
}

function commit(dir: string, files: Record<string, string>, msg: string): void {
  for (const [file, text] of Object.entries(files)) {
    Bun.spawnSync([
      'mkdir',
      '-p',
      join(dir, file, '..'),
    ]);
    writeFileSync(join(dir, file), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', msg);
}

function feature(repo: string, files: Record<string, string>): void {
  git(repo, 'branch', 'feature');
  const wt = join(stateDir(), 'feature');
  git(repo, 'worktree', 'add', '-q', wt, 'feature');
  commit(wt, files, 'feature work');
}

test('createWorktree makes igor/<id> under the state dir, once', () => {
  const repo = scratchRepo();
  const state = stateDir();
  const first = createWorktree(repo, state, 7, 'main');
  expect(first).toEqual({
    branch: 'igor/7',
    path: join(state, 'worktrees', '7'),
  });
  expect(git(first.path, 'branch', '--show-current')).toBe('igor/7');
  expect(createWorktree(repo, state, 7, 'main')).toEqual(first);
});

test('createWorktree branches from the base, not the checkout', () => {
  const repo = scratchRepo();
  const main = git(repo, 'rev-parse', 'main');
  git(repo, 'checkout', '-q', '-b', 'elsewhere');
  commit(
    repo,
    {
      'x.txt': 'x\n',
    },
    'elsewhere',
  );
  const { path } = createWorktree(repo, stateDir(), 8, 'main');
  expect(git(path, 'rev-parse', 'HEAD')).toBe(main);
});

test('createWorktree reuses an existing igor/<id> branch', () => {
  const repo = scratchRepo();
  git(repo, 'branch', 'igor/9');
  commit(
    repo,
    {
      'later.txt': 'later\n',
    },
    'main moves on',
  );
  const kept = git(repo, 'rev-parse', 'igor/9');
  const { path } = createWorktree(repo, stateDir(), 9, 'main');
  expect(git(path, 'branch', '--show-current')).toBe('igor/9');
  expect(git(path, 'rev-parse', 'HEAD')).toBe(kept);
});

test('diffStat counts the change and names the test files', () => {
  const repo = scratchRepo();
  commit(
    repo,
    {
      'a.ts': 'one\ntwo\n',
    },
    'base',
  );
  feature(repo, {
    'a.test.ts': 'test\n',
    'a.ts': 'one\nthree\nfour\n',
    'tests/b.ts': 'b\n',
  });
  expect(diffStat(repo, 'main', 'feature')).toEqual({
    added: 4,
    files: 3,
    removed: 1,
    testFiles: [
      'a.test.ts',
      'tests/b.ts',
    ],
  });
});

test('commitWork commits where git has no name or email set', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'b.ts'), 'b\n');
  const home = process.env.HOME;
  {
    using restore = new DisposableStack();
    restore.defer(() => {
      process.env.HOME = home;
    });
    process.env.HOME = stateDir();
    expect(commitWork(repo, 'add b').ok).toBe(true);
  }
  expect(git(repo, 'log', '-1', '--format=%cn <%ce>')).toBe(
    'Igor <noreply@igor.bot>',
  );
});
