import { run } from './run.ts';

const lockFiles = [
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
  'package-lock.json',
  'pnpm-lock.yaml',
  'poetry.lock',
  'uv.lock',
  'yarn.lock',
];

export function isLockFile(path: string): boolean {
  return lockFiles.includes(path.split('/').at(-1) ?? '');
}

type Changed = {
  lines: number;
  path: string;
};

function changes(dir: string, base: string): Changed[] {
  run(dir, [
    'add',
    '-A',
    '--intent-to-add',
    '.',
  ]);
  return run(dir, [
    'diff',
    '--numstat',
    base,
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((row) => {
      const [plus = '', minus = '', path = ''] = row.split('\t');
      return {
        path,
        lines: (Number(plus) || 0) + (Number(minus) || 0),
      };
    })
    .filter((c) => !isLockFile(c.path));
}

export function changedLines(dir: string, base: string): number {
  return changes(dir, base).reduce((sum, c) => sum + c.lines, 0);
}
