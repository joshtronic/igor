import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ran } from './run.ts';
import { identity, run, withoutGitVars } from './run.ts';

export type Kept = {
  from: string;
  path: string;
};

export const evidenceBranch = 'igor/evidence';

const remote = `refs/remotes/origin/${evidenceBranch}`;

function indexed(repo: string, index: string, args: string[]): Ran {
  return run(repo, args, {
    ...withoutGitVars(),
    GIT_INDEX_FILE: index,
  });
}

function treeOf(repo: string, index: string, files: Kept[]): string {
  for (const file of files) {
    const blob = indexed(repo, index, [
      'hash-object',
      '-w',
      file.from,
    ]).out;
    indexed(repo, index, [
      'update-index',
      '--add',
      '--cacheinfo',
      `100644,${blob},${file.path}`,
    ]);
  }
  return indexed(repo, index, [
    'write-tree',
  ]).out;
}

function committed(
  repo: string,
  index: string,
  files: Kept[],
  parent: string,
): string {
  if (parent !== '') {
    indexed(repo, index, [
      'read-tree',
      parent,
    ]);
  }
  return indexed(repo, index, [
    ...identity(repo),
    'commit-tree',
    treeOf(repo, index, files),
    ...(parent === ''
      ? []
      : [
          '-p',
          parent,
        ]),
    '-m',
    'chore: keep evidence',
  ]).out;
}

function isKept(
  repo: string,
  index: string,
  files: Kept[],
  at: string,
): boolean {
  return (
    at !== ''
    && files.every(
      (file) =>
        indexed(repo, index, [
          'cat-file',
          '-e',
          `${at}:${file.path}`,
        ]).ok,
    )
  );
}

export function keepFiles(repo: string, files: Kept[]): Ran {
  const dir = mkdtempSync(join(tmpdir(), 'igor-index-'));
  using cleanup = new DisposableStack();
  cleanup.defer(() =>
    rmSync(dir, {
      force: true,
      recursive: true,
    }),
  );
  const index = join(dir, 'index');
  indexed(repo, index, [
    'fetch',
    '-q',
    'origin',
    `+refs/heads/${evidenceBranch}:${remote}`,
  ]);
  const parent = indexed(repo, index, [
    'rev-parse',
    '--verify',
    '--quiet',
    remote,
  ]).out;
  if (isKept(repo, index, files, parent)) {
    return {
      ok: true,
      out: parent,
    };
  }
  const commit = committed(repo, index, files, parent);
  const pushed = indexed(repo, index, [
    'push',
    '-q',
    'origin',
    `${commit}:refs/heads/${evidenceBranch}`,
  ]);
  return pushed.ok
    ? {
        ok: true,
        out: commit,
      }
    : pushed;
}
