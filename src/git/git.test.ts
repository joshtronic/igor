import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { branchOf, commitWork, createWorktree, diffStat } from './index.ts';

const dark = {
  id: 7,
  title: 'Add a dark mode',
};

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

test('an item branch is igor/<id>-<slug of its title>', () => {
  expect(branchOf(dark)).toBe('igor/7-add-a-dark-mode');
  expect(
    branchOf({
      id: 3,
      title: 'Fix the "Save" button, then…',
    }),
  ).toBe('igor/3-fix-the-save-button-then');
  expect(
    branchOf({
      id: 4,
      title: 'Make every report export as CSV and keep the old one',
    }),
  ).toBe('igor/4-make-every-report-export-as-csv-and-keep');
  expect(
    branchOf({
      id: 6,
      title: 'Rename the configuration-management-subsystem to x',
    }),
  ).toBe('igor/6-rename-the-configuration-management');
  expect(
    branchOf({
      id: 5,
      title: '…',
    }),
  ).toBe('igor/5');
});

test('createWorktree makes the item branch under the state dir, once', () => {
  const repo = scratchRepo();
  const state = stateDir();
  const first = createWorktree(repo, state, dark, 'main');
  expect(first).toEqual({
    branch: 'igor/7-add-a-dark-mode',
    path: join(state, 'worktrees', '7'),
  });
  expect(git(first.path, 'branch', '--show-current')).toBe(first.branch);
  expect(createWorktree(repo, state, dark, 'main')).toEqual(first);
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
  const { path } = createWorktree(repo, stateDir(), dark, 'main');
  expect(git(path, 'rev-parse', 'HEAD')).toBe(main);
});

test('createWorktree reuses an existing item branch', () => {
  const repo = scratchRepo();
  git(repo, 'branch', 'igor/7-add-a-dark-mode');
  commit(
    repo,
    {
      'later.txt': 'later\n',
    },
    'main moves on',
  );
  const kept = git(repo, 'rev-parse', 'igor/7-add-a-dark-mode');
  const { path } = createWorktree(repo, stateDir(), dark, 'main');
  expect(git(path, 'branch', '--show-current')).toBe('igor/7-add-a-dark-mode');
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
