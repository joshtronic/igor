import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { createWorktree, diffStat, shipBranch } from './index.ts';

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

function snapshot(repo: string): string {
  const status = git(repo, 'status', '--porcelain');
  const head = git(repo, 'rev-parse', 'HEAD');
  return `${head}\n${status}\n${readFileSync(join(repo, 'notes.txt'), 'utf8')}`;
}

function dirty(repo: string): void {
  commit(
    repo,
    {
      'notes.txt': 'base\n',
    },
    'notes',
  );
  writeFileSync(join(repo, 'notes.txt'), 'uncommitted edit\n');
  writeFileSync(join(repo, 'untracked.txt'), 'new\n');
}

function withOrigin(repo: string): string {
  const bare = join(stateDir(), 'origin.git');
  git(repo, 'init', '-q', '--bare', '-b', 'main', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  return bare;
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

test('shipBranch merges into origin and leaves the checkout alone', () => {
  const repo = scratchRepo();
  dirty(repo);
  const bare = withOrigin(repo);
  feature(repo, {
    'b.ts': 'b\n',
  });
  const before = snapshot(repo);
  const shipped = shipBranch(repo, stateDir(), 'feature', 'main');
  expect(shipped.ok).toBe(true);
  const parents = git(bare, 'log', '-1', '--format=%P', 'main').split(' ');
  expect(parents).toHaveLength(2);
  expect(git(bare, 'rev-parse', 'main')).toBe(shipped.ok ? shipped.sha : '');
  expect(snapshot(repo)).toBe(before);
  expect(existsSync(join(repo, 'untracked.txt'))).toBe(true);
});

test('a rejected push is ok: false, with git’s output', () => {
  const repo = scratchRepo();
  const bare = withOrigin(repo);
  writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', {
    mode: 0o755,
  });
  feature(repo, {
    'b.ts': 'b\n',
  });
  const shipped = shipBranch(repo, stateDir(), 'feature', 'main');
  expect(shipped).toMatchObject({
    ok: false,
  });
  expect(shipped.ok ? '' : shipped.output).toContain('pre-receive hook');
});

test('without origin, main checked out in the checkout is refused', () => {
  const repo = scratchRepo();
  feature(repo, {
    'b.ts': 'b\n',
  });
  expect(shipBranch(repo, stateDir(), 'feature', 'main')).toEqual({
    ok: false,
    output: `main is checked out at ${repo}`,
  });
});

test('without origin, main moves when no worktree has it', () => {
  const repo = scratchRepo();
  feature(repo, {
    'b.ts': 'b\n',
  });
  git(repo, 'checkout', '-q', '-b', 'elsewhere');
  const shipped = shipBranch(repo, stateDir(), 'feature', 'main');
  expect(shipped.ok).toBe(true);
  expect(git(repo, 'rev-parse', 'main')).toBe(shipped.ok ? shipped.sha : '');
});

test('a conflict is ok: false and leaves every worktree clean', () => {
  const repo = scratchRepo();
  commit(
    repo,
    {
      'a.ts': 'base\n',
    },
    'base',
  );
  withOrigin(repo);
  feature(repo, {
    'a.ts': 'theirs\n',
  });
  commit(
    repo,
    {
      'a.ts': 'ours\n',
    },
    'ours',
  );
  git(repo, 'push', '-q', 'origin', 'main');
  const state = stateDir();
  const shipped = shipBranch(repo, state, 'feature', 'main');
  expect(shipped).toMatchObject({
    ok: false,
  });
  const lists = git(repo, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));
  for (const wt of lists) {
    expect(git(wt, 'status', '--porcelain')).toBe('');
  }
});

test('a second ship reuses Igor’s worktree and builds on the first', () => {
  const repo = scratchRepo();
  const bare = withOrigin(repo);
  const state = stateDir();
  feature(repo, {
    'b.ts': 'b\n',
  });
  expect(shipBranch(repo, state, 'feature', 'main').ok).toBe(true);
  git(repo, 'branch', 'second', 'main');
  const wt = join(stateDir(), 'second');
  git(repo, 'worktree', 'add', '-q', wt, 'second');
  commit(
    wt,
    {
      'c.ts': 'c\n',
    },
    'second work',
  );
  expect(shipBranch(repo, state, 'second', 'main').ok).toBe(true);
  const files = git(bare, 'ls-tree', '--name-only', 'main').split('\n');
  expect(files).toEqual(
    expect.arrayContaining([
      'b.ts',
      'c.ts',
    ]),
  );
});

test('shipping works where git has no name or email set', () => {
  const repo = scratchRepo();
  const bare = withOrigin(repo);
  feature(repo, {
    'b.ts': 'b\n',
  });
  const home = process.env.HOME;
  {
    using restore = new DisposableStack();
    restore.defer(() => {
      process.env.HOME = home;
    });
    process.env.HOME = stateDir();
    expect(shipBranch(repo, stateDir(), 'feature', 'main').ok).toBe(true);
  }
  expect(git(bare, 'log', '-1', '--format=%cn <%ce>', 'main')).toBe(
    'Igor <noreply@igor.bot>',
  );
});
