import { run } from './run.ts';

const lockFiles = [
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
];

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
    .filter((c) => !lockFiles.includes(c.path.split('/').at(-1) ?? ''));
}

export function changedLines(dir: string, base: string): number {
  return changes(dir, base).reduce((sum, c) => sum + c.lines, 0);
}

export function changedFiles(dir: string, base: string): string[] {
  return changes(dir, base).map((c) => `${c.path} (${c.lines})`);
}

export function keepOnly(dir: string, base: string, keep: string[]): void {
  for (const { path } of changes(dir, base)) {
    if (!keep.includes(path)) {
      const isInBase = run(dir, [
        'cat-file',
        '-e',
        `${base}:${path}`,
      ]).ok;
      run(
        dir,
        isInBase
          ? [
              'checkout',
              base,
              '--',
              path,
            ]
          : [
              'rm',
              '-q',
              '-f',
              '--',
              path,
            ],
      );
    }
  }
}
