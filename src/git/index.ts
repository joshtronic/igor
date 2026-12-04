import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Ran } from './run.ts';
import { gitOutput, run, withoutGitVars } from './run.ts';
import type { Shipped } from './ship.ts';
import { identity, shipBranch } from './ship.ts';

export type { Shipped };

export { gitOutput, shipBranch, withoutGitVars };

export type DiffStat = {
  added: number;
  files: number;
  removed: number;
  testFiles: string[];
};

export function createWorktree(
  repo: string,
  stateDir: string,
  itemId: number,
  base: string,
): {
  branch: string;
  path: string;
} {
  const branch = `igor/${itemId}`;
  const path = join(stateDir, 'worktrees', String(itemId));
  if (!existsSync(path)) {
    const hasBranch = run(repo, [
      'rev-parse',
      '--verify',
      '--quiet',
      branch,
    ]).ok;
    const add = hasBranch
      ? [
          path,
          branch,
        ]
      : [
          '-b',
          branch,
          path,
          base,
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

function isTestFile(file: string): boolean {
  return /\.test\./.test(file) || /(^|\/)tests?\//.test(file);
}

export function diffStat(repo: string, base: string, branch: string): DiffStat {
  const rows = run(repo, [
    'diff',
    '--numstat',
    '--no-renames',
    `${base}...${branch}`,
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((r) => r.split('\t'));
  return {
    added: rows.reduce((n, r) => n + (Number(r[0]) || 0), 0),
    files: rows.length,
    removed: rows.reduce((n, r) => n + (Number(r[1]) || 0), 0),
    testFiles: rows.map((r) => r[2] ?? '').filter(isTestFile),
  };
}

export function writtenFiles(dir: string): string[] {
  return run(dir, [
    'status',
    '--porcelain',
    '--ignored',
    '--untracked-files=all',
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((line) => line.replace(/^[ !?ACDMRTU]{1,2} /, ''))
    .sort();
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
  if (staged.ok) {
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
