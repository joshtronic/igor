import type { Ran } from './run.ts';
import { identity, run } from './run.ts';

export type Updated =
  | {
      state: 'current' | 'merged';
    }
  | {
      files: string[];
      state: 'conflicts';
    }
  | {
      out: string;
      state: 'failed' | 'refused';
    };

function lines(ran: Ran): string[] {
  return ran.out.split('\n').filter(Boolean);
}

export function isMerging(dir: string): boolean {
  return run(dir, [
    'rev-parse',
    '-q',
    '--verify',
    'MERGE_HEAD',
  ]).ok;
}

function unmerged(dir: string): string[] {
  return lines(
    run(dir, [
      'diff',
      '--name-only',
      '--diff-filter=U',
    ]),
  );
}

function abandoned(worktree: string, out: string): Updated {
  if (!isMerging(worktree)) {
    return {
      out,
      state: 'failed',
    };
  }
  run(worktree, [
    'merge',
    '--abort',
  ]);
  return {
    out,
    state: 'refused',
  };
}

function mergeIn(
  repo: string,
  worktree: string,
  upstream: string,
  message: string,
): Updated {
  const merged = run(worktree, [
    ...identity(repo),
    'merge',
    '-m',
    message,
    upstream,
  ]);
  const files = merged.ok ? [] : unmerged(worktree);
  if (files.length > 0) {
    return {
      files,
      state: 'conflicts',
    };
  }
  return merged.ok
    ? {
        state: 'merged',
      }
    : abandoned(worktree, merged.out);
}

export function fetchBase(repo: string, base: string): Ran {
  return run(repo, [
    'fetch',
    '-q',
    'origin',
    base,
  ]);
}

export function hasBase(dir: string, ref: string, base: string): boolean {
  return run(dir, [
    'merge-base',
    '--is-ancestor',
    `origin/${base}`,
    ref,
  ]).ok;
}

export function updateBranch(
  repo: string,
  worktree: string,
  base: string,
  message: string,
): Updated {
  const fetched = fetchBase(repo, base);
  if (!fetched.ok) {
    return {
      out: fetched.out,
      state: 'failed',
    };
  }
  return hasBase(worktree, 'HEAD', base)
    ? {
        state: 'current',
      }
    : mergeIn(repo, worktree, `origin/${base}`, message);
}

export function conflictsLeft(dir: string): string[] {
  if (!isMerging(dir)) {
    return [];
  }
  return unmerged(dir).filter((file) =>
    lines(
      run(dir, [
        'grep',
        '-l',
        '-E',
        '^(<<<<<<<|>>>>>>>) ',
        '--',
        file,
      ]),
    ).includes(file),
  );
}
