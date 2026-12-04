import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Ran } from './run.ts';
import { run } from './run.ts';

export type Shipped =
  | {
      ok: true;
      sha: string;
    }
  | {
      ok: false;
      output: string;
    };

function checkedOutAt(repo: string, branch: string): string | undefined {
  const blocks = run(repo, [
    'worktree',
    'list',
    '--porcelain',
  ]).out.split('\n\n');
  const found = blocks.find((b) =>
    b.split('\n').includes(`branch refs/heads/${branch}`),
  );
  return found?.split('\n')[0]?.replace(/^worktree /, '');
}

function shipWorktree(
  repo: string,
  stateDir: string,
  base: string,
): Ran & {
  path: string;
} {
  const path = join(
    stateDir,
    'worktrees',
    `ship-${Bun.hash(repo).toString(16)}`,
  );
  const ran = existsSync(path)
    ? run(path, [
        'checkout',
        '-q',
        '--detach',
        base,
      ])
    : run(repo, [
        'worktree',
        'add',
        '-q',
        '--detach',
        path,
        base,
      ]);
  return {
    ...ran,
    path,
  };
}

function base(
  repo: string,
  into: string,
): {
  hasOrigin: boolean;
  ran: Ran;
  ref: string;
} {
  const hasOrigin = run(repo, [
    'remote',
    'get-url',
    'origin',
  ]).ok;
  if (!hasOrigin) {
    const at = checkedOutAt(repo, into);
    const ran = at
      ? {
          ok: false,
          out: `${into} is checked out at ${at}`,
        }
      : {
          ok: true,
          out: '',
        };
    return {
      hasOrigin,
      ran,
      ref: into,
    };
  }
  return {
    hasOrigin,
    ran: run(repo, [
      'fetch',
      '-q',
      'origin',
      into,
    ]),
    ref: `origin/${into}`,
  };
}

export function identity(repo: string): string[] {
  if (
    run(repo, [
      'config',
      'user.email',
    ]).ok
  ) {
    return [];
  }
  return [
    '-c',
    'user.name=Igor',
    '-c',
    'user.email=noreply@igor.bot',
  ];
}

function failed(output: string): Shipped {
  return {
    output,
    ok: false,
  };
}

function mergeIn(
  path: string,
  repo: string,
  branch: string,
  into: string,
): Ran {
  const merged = run(path, [
    ...identity(repo),
    'merge',
    '--no-ff',
    '--no-edit',
    '-m',
    `Merge ${branch} into ${into}`,
    branch,
  ]);
  if (!merged.ok) {
    run(path, [
      'merge',
      '--abort',
    ]);
  }
  return merged;
}

function publish(
  repo: string,
  path: string,
  into: string,
  hasOrigin: boolean,
  old: string,
): Ran & {
  sha: string;
} {
  const sha = run(path, [
    'rev-parse',
    'HEAD',
  ]).out;
  const ran = hasOrigin
    ? run(path, [
        'push',
        '-q',
        'origin',
        `HEAD:refs/heads/${into}`,
      ])
    : run(repo, [
        'update-ref',
        `refs/heads/${into}`,
        sha,
        old,
      ]);
  return {
    ...ran,
    sha,
  };
}

export function shipBranch(
  repo: string,
  stateDir: string,
  branch: string,
  into: string,
): Shipped {
  const from = base(repo, into);
  const old = run(repo, [
    'rev-parse',
    from.ref,
  ]).out;
  if (!from.ran.ok) {
    return failed(from.ran.out);
  }
  const wt = shipWorktree(repo, stateDir, from.ref);
  if (!wt.ok) {
    return failed(wt.out);
  }
  const merged = mergeIn(wt.path, repo, branch, into);
  if (!merged.ok) {
    return failed(merged.out);
  }
  const published = publish(repo, wt.path, into, from.hasOrigin, old);
  return published.ok
    ? {
        ok: true,
        sha: published.sha,
      }
    : failed(published.out);
}
