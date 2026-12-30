import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ran } from './run.ts';
import { diffRows, gitOutput, identity, run, withoutGitVars } from './run.ts';
import { isTestFile } from './test-files.ts';
import type { Updated } from './update.ts';
import {
  conflictsLeft,
  fetchBase,
  hasBase,
  isMerging,
  updateBranch,
} from './update.ts';

export { addedLines } from './added-lines.ts';
export type { AppCheck } from './app-check.ts';
export { appPermissions, checkApp, newAppLink } from './app-check.ts';
export type { Callers } from './callers.ts';
export { callersIn, changedFunctions } from './callers.ts';
export type { Kept } from './evidence-branch.ts';
export { keepFiles } from './evidence-branch.ts';
export type { GithubApp, Signed } from './github-app.ts';
export { appProblem, signedEnv, useGithubApp } from './github-app.ts';
export { isRuleFile, rulesChanged, rulesRefusal } from './rules.ts';
export { changedLines, isLockFile } from './size.ts';
export type { TestFiles } from './test-files.ts';
export { testsIn } from './test-files.ts';
export type { Updated };
export {
  conflictsLeft,
  fetchBase,
  gitOutput,
  hasBase,
  updateBranch,
  withoutGitVars,
};

export type DiffStat = {
  added: number;
  files: number;
  removed: number;
  testFiles: string[];
};

export type Titled = {
  id: number;
  title: string;
  family?: {
    branch: string;
  } | null;
};

const slugLength = 40;

function slugOf(title: string): string {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  let slug = '';
  for (const word of words) {
    const longer = slug === '' ? word : `${slug}-${word}`;
    if (longer.length > slugLength) {
      break;
    }
    slug = longer;
  }
  return slug;
}

export function branchOf(item: Titled): string {
  if (item.family) {
    return item.family.branch;
  }
  const slug = slugOf(item.title);
  return slug === '' ? `igor/${item.id}` : `igor/${item.id}-${slug}`;
}

export function removeWorktree(repo: string, path: string): Ran {
  return run(repo, [
    'worktree',
    'remove',
    '--force',
    path,
  ]);
}

export function deleteBranch(repo: string, branch: string): Ran {
  return run(repo, [
    'branch',
    '-D',
    branch,
  ]);
}

export function headOf(repo: string, ref: string): string {
  return (
    gitOutput(repo, [
      'rev-parse',
      ref,
    ])?.trim() ?? ''
  );
}

export function hasRemoteBranch(repo: string, branch: string): boolean {
  return (
    run(repo, [
      'ls-remote',
      '--heads',
      'origin',
      branch,
    ]).out !== ''
  );
}

export function deleteRemoteBranch(repo: string, branch: string): Ran {
  return run(repo, [
    'push',
    '-q',
    'origin',
    '--delete',
    branch,
  ]);
}

export function pushBranch(repo: string, branch: string): Ran {
  return run(repo, [
    'push',
    '-q',
    'origin',
    `refs/heads/${branch}:refs/heads/${branch}`,
  ]);
}

function hasRef(repo: string, ref: string): boolean {
  return run(repo, [
    'rev-parse',
    '--verify',
    '--quiet',
    ref,
  ]).ok;
}

export function fetchBranch(repo: string, branch: string): Ran {
  return run(repo, [
    'fetch',
    '-q',
    'origin',
    `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
  ]);
}

export function worktreeOf(stateDir: string, itemId: number): string {
  return join(stateDir, 'worktrees', String(itemId));
}

export function createWorktree(
  repo: string,
  stateDir: string,
  item: Titled,
  base: string,
  path = worktreeOf(stateDir, item.id),
): {
  branch: string;
  path: string;
} {
  const branch = branchOf(item);
  if (!existsSync(path)) {
    const remote = `refs/remotes/origin/${branch}`;
    const add = hasRef(repo, branch)
      ? [
          path,
          branch,
        ]
      : [
          '-b',
          branch,
          path,
          hasRef(repo, remote) ? remote : base,
        ];
    run(repo, [
      'worktree',
      'add',
      '-q',
      ...add,
    ]);
  }
  return {
    branch,
    path,
  };
}

export function diffStat(repo: string, base: string, branch: string): DiffStat {
  const rows = diffRows(repo, '--numstat', `${base}...${branch}`);
  return {
    added: rows.reduce((n, r) => n + (Number(r[0]) || 0), 0),
    files: rows.length,
    removed: rows.reduce((n, r) => n + (Number(r[1]) || 0), 0),
    testFiles: rows.map((r) => r[2] ?? '').filter(isTestFile),
  };
}

export function commitMsgHook(repo: string, message: string): Ran {
  const dir = mkdtempSync(join(tmpdir(), 'igor-msg-'));
  const file = join(dir, 'message');
  writeFileSync(file, `${message}\n`);
  const heard = run(repo, [
    'hook',
    'run',
    '--ignore-missing',
    'commit-msg',
    '--',
    file,
  ]);
  rmSync(dir, {
    force: true,
    recursive: true,
  });
  return heard;
}

export function commitWork(dir: string, message: string): Ran {
  run(dir, [
    'add',
    '-A',
  ]);
  const staged = run(dir, [
    'diff',
    '--cached',
    '--quiet',
  ]);
  if (staged.ok && !isMerging(dir)) {
    return {
      ok: true,
      out: '',
    };
  }
  return run(dir, [
    ...identity(dir),
    'commit',
    '-q',
    '-m',
    message,
  ]);
}

export function pushRef(repo: string, ref: string, branch: string): Ran {
  return run(repo, [
    'push',
    '-q',
    'origin',
    `${ref}:refs/heads/${branch}`,
  ]);
}

export function branchAt(dir: string, branch: string, ref = 'HEAD'): Ran {
  return run(dir, [
    'branch',
    '-f',
    branch,
    ref,
  ]);
}
