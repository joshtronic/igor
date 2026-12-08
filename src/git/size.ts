import { run } from './run.ts';

const lockFiles = [
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
];

export function changedLines(dir: string, base: string): number {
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
    .map((row) => row.split('\t'))
    .filter(
      ([, , path = '']) => !lockFiles.includes(path.split('/').at(-1) ?? ''),
    )
    .reduce(
      (sum, [plus, minus]) => sum + (Number(plus) || 0) + (Number(minus) || 0),
      0,
    );
}
