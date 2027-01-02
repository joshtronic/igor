import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { gitOutput } from '../src/git/index.ts';
import { gateSteps, suiteStep } from './evidence.ts';
import { isTest, run, testTimeout } from './evidence-run.ts';
import { emptyHome, hermeticEnv, runGate } from './hermetic.ts';

const importPath = /from '(\.{1,2}\/[^']+)'/g;

function targets(testFile: string, source: string): string[] {
  return [
    ...source.matchAll(importPath),
  ].flatMap((m) => {
    const path = normalize(join(dirname(testFile), m[1] ?? ''));
    return [
      path,
      `${path}.ts`,
      join(path, 'index.ts'),
    ];
  });
}

export function relatedTests(
  staged: string[],
  tests: Map<string, string>,
): string[] {
  const changed = new Set(staged);
  return [
    ...tests,
  ]
    .filter(
      ([file, source]) =>
        changed.has(file) || targets(file, source).some((t) => changed.has(t)),
    )
    .map(([file]) => file)
    .sort();
}

export function commitSteps(
  packageJson: string,
  related: string[],
): string[][] {
  const steps = gateSteps(packageJson).filter((s) => s.join(' ') !== suiteStep);
  if (related.length === 0) {
    return steps;
  }
  return [
    ...steps,
    [
      'bun',
      'test',
      testTimeout,
      ...related,
    ],
  ];
}

function gitNames(root: string, args: string[]): string[] {
  return run(root, [
    'git',
    ...args,
  ])
    .out.split('\n')
    .filter(Boolean);
}

export function changedGate(root: string, changed: string[]): number {
  const tests = new Map(
    gitNames(root, [
      'ls-files',
    ])
      .filter(isTest)
      .map((file) => [
        file,
        readFileSync(join(root, file), 'utf8'),
      ]),
  );
  const pkg = readFileSync(join(root, 'package.json'), 'utf8');
  return runGate(root, commitSteps(pkg, relatedTests(changed, tests)));
}

function redGate(root: string, file: string, expected: string): number {
  const failed = runGate(
    root,
    commitSteps(readFileSync(join(root, 'package.json'), 'utf8'), []),
  );
  if (failed !== 0) {
    return failed;
  }
  const result = Bun.spawnSync(
    [
      'bun',
      'test',
      testTimeout,
      `./${file}`,
    ],
    {
      cwd: root,
      env: {
        ...hermeticEnv(emptyHome()),
        NO_COLOR: '1',
      },
    },
  );
  const log = result.stderr.toString();
  if (process.env.NODE_ENV !== 'test') {
    process.stderr.write(log);
  }
  const failures = log.split('\n').filter((line) => line.startsWith('(fail) '));
  const name = failures[0]?.slice(7).replace(/ \[\d+(?:\.\d+)?(?:ms|s)\]$/, '');
  return result.exitCode === 1
    && failures.length === 1
    && name === expected
    && /^error: expect\(/m.test(log)
    && !/Unhandled error|^\s*\d+ error/m.test(log)
    ? 0
    : 1;
}

export function stagedGate(root: string, expected?: string): number {
  const staged = gitNames(root, [
    'diff',
    '--cached',
    '--name-only',
  ]);
  if (expected === undefined) {
    return changedGate(
      root,
      gitNames(root, [
        'diff',
        '--cached',
        '--name-only',
        '--diff-filter=ACMR',
      ]),
    );
  }
  const [file] = staged;
  if (
    staged.length !== 1
    || !file?.endsWith('.test.ts')
    || file.startsWith('checks/fixtures/')
    || gitNames(root, [
      'diff',
      '--name-only',
    ]).length > 0
    || gitNames(root, [
      'diff',
      '--cached',
      '--diff-filter=AM',
      '--name-only',
    ]).length !== 1
  ) {
    return 1;
  }
  return redGate(root, file, expected);
}

export function commitGate(root: string, sha: string): number {
  const branch = gitOutput(root, [
    'diff',
    '--name-only',
    '--diff-filter=ACMR',
    `origin/main...${sha}`,
  ]);
  const tip = gitNames(root, [
    'diff-tree',
    '-r',
    '--root',
    '-m',
    '--first-parent',
    '--no-commit-id',
    '--name-only',
    '--diff-filter=ACMR',
    sha,
  ]);
  return changedGate(root, [
    ...tip,
    ...(branch ?? '').split('\n'),
  ]);
}
