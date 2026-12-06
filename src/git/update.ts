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
      state: 'failed';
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

function mergeIn(repo: string, worktree: string, upstream: string): Updated {
  const merged = run(worktree, [
    ...identity(repo),
    'merge',
    '--no-edit',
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
    : {
        out: merged.out,
        state: 'failed',
      };
}

export function updateBranch(
  repo: string,
  worktree: string,
  base: string,
): Updated {
  const fetched = run(repo, [
    'fetch',
    '-q',
    'origin',
    base,
  ]);
  if (!fetched.ok) {
    return {
      out: fetched.out,
      state: 'failed',
    };
  }
  const upstream = `origin/${base}`;
  const has = run(worktree, [
    'merge-base',
    '--is-ancestor',
    upstream,
    'HEAD',
  ]);
  return has.ok
    ? {
        state: 'current',
      }
    : mergeIn(repo, worktree, upstream);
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
