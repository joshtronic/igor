import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { gateSteps, suiteStep } from './evidence.ts';
import { isTest, run, testTimeout } from './evidence-run.ts';
import { runGate } from './hermetic.ts';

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

export function stagedGate(root: string): number {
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

export function commitGate(root: string, sha: string): number {
  return changedGate(
    root,
    gitNames(root, [
      'diff-tree',
      '-r',
      '--root',
      '-m',
      '--first-parent',
      '--no-commit-id',
      '--name-only',
      '--diff-filter=ACMR',
      sha,
    ]),
  );
}
