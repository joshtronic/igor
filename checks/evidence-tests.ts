import ts from 'typescript';
import { parse, walk } from './code.ts';
import type { Case } from './evidence-run.ts';
import { isTest, run } from './evidence-run.ts';

export type TestChanges = {
  added: number;
  changed: number;
  existing: Set<string>;
  removed: number;
};

function isTestCall(node: ts.CallExpression): boolean {
  const callee = ts.isPropertyAccessExpression(node.expression)
    ? node.expression.expression
    : node.expression;
  return (
    ts.isIdentifier(callee)
    && [
      'it',
      'test',
    ].includes(callee.text)
  );
}

function titles(text: string): Map<string, string> {
  const found = new Map<string, string>();
  walk(parse(text), (node) => {
    const title = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    const isTitled =
      title !== undefined
      && ts.isCallExpression(node)
      && isTestCall(node)
      && ts.isStringLiteralLike(title);
    if (isTitled) {
      found.set(title.text, node.getText());
    }
  });
  return found;
}

function keyOf(file: string, name: string): string {
  return `${file}\t${name}`;
}

export function testChanges(root: string, base: string): TestChanges {
  const files = run(root, [
    'git',
    'diff',
    '--name-only',
    '--no-renames',
    `${base}...HEAD`,
  ])
    .out.split('\n')
    .filter(isTest);
  const result: TestChanges = {
    added: 0,
    changed: 0,
    existing: new Set(),
    removed: 0,
  };
  for (const file of files) {
    const before = titles(
      run(root, [
        'git',
        'show',
        `${base}:${file}`,
      ]).out,
    );
    const after = titles(
      run(root, [
        'git',
        'show',
        `HEAD:${file}`,
      ]).out,
    );
    tally(result, file, before, after);
  }
  return result;
}

function tally(
  result: TestChanges,
  file: string,
  before: Map<string, string>,
  after: Map<string, string>,
): void {
  for (const [name, text] of after) {
    const was = before.get(name);
    if (was === undefined) {
      result.added += 1;
    } else if (was === text) {
      result.existing.add(keyOf(file, name));
    } else {
      result.changed += 1;
    }
  }
  result.removed += [
    ...before.keys(),
  ].filter((name) => !after.has(name)).length;
}

export function testCount(t: TestChanges): string {
  const counts = [
    `${t.added} added`,
    `${t.changed} changed`,
    `${t.removed} removed`,
  ];
  return `🧮 Tests: ${counts.join(', ')}`;
}

export function shown(
  t: TestChanges,
  cases: Case[],
): {
  hidden: number;
  listed: Case[];
} {
  function isHidden(c: Case): boolean {
    return c.passed && t.existing.has(keyOf(c.file, c.name));
  }
  return {
    hidden: cases.filter(isHidden).length,
    listed: cases.filter((c) => !isHidden(c)),
  };
}
