import ts from 'typescript';
import { parse, walk } from './code.ts';
import type { Case } from './evidence-run.ts';
import { isTest, run } from './evidence-run.ts';
import { caseLine } from './evidence-text.ts';

type Touched = {
  file: string;
  isChanged: boolean;
  name: string;
};

type Named = {
  file: string;
  name: string;
};

export type TestChanges = {
  existing: Set<string>;
  removed: Named[];
  touched: Touched[];
};

export type Listed = {
  failed: number;
  lines: string[];
  skipped: number;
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
    existing: new Set(),
    removed: [],
    touched: [],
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
    if (was === text) {
      result.existing.add(keyOf(file, name));
    } else {
      result.touched.push({
        file,
        name,
        isChanged: was !== undefined,
      });
    }
  }
  for (const name of before.keys()) {
    if (!after.has(name)) {
      result.removed.push({
        file,
        name,
      });
    }
  }
}

export function testCount(t: TestChanges): string {
  const changed = t.touched.filter((x) => x.isChanged).length;
  const counts = [
    `${t.touched.length - changed} added`,
    `${changed} changed`,
    `${t.removed.length} removed`,
  ];
  return counts.join(', ');
}

function label(x: Touched): string {
  return x.isChanged ? `${x.name} (changed)` : x.name;
}

function namesIn(t: TestChanges, file: string): string[] {
  return [
    ...t.touched.filter((x) => x.file === file).map(label),
    ...t.removed
      .filter((x) => x.file === file)
      .map((x) => `${x.name} (removed)`),
  ];
}

export function testList(t: TestChanges): string {
  const files = [
    ...new Set(
      [
        ...t.touched,
        ...t.removed,
      ].map((x) => x.file),
    ),
  ];
  return files
    .map((f) => {
      const names = namesIn(t, f).map((n) => `- ${n}`);
      return `**${f}**\n\n${names.join('\n')}`;
    })
    .join('\n\n');
}

function missing(t: TestChanges, cases: Case[], ran: Set<string>): string[] {
  return t.touched
    .filter((x) => !ran.has(keyOf(x.file, x.name)))
    .map((x) => {
      const hasRun = cases.some((c) => c.file === x.file);
      const why = hasRun
        ? 'did not run'
        : 'did not run: its file failed to load';
      return `- ❌ ${label(x)} (${why})`;
    });
}

export function listed(t: TestChanges, cases: Case[]): Listed {
  const byKey = new Map(
    t.touched.map((x) => [
      keyOf(x.file, x.name),
      x,
    ]),
  );
  const shown = cases.filter(
    (c) => !(c.passed && t.existing.has(keyOf(c.file, c.name))),
  );
  const lines = shown.map((c) => {
    const x = byKey.get(keyOf(c.file, c.name));
    const name = x ? label(x) : c.name;
    return caseLine(c, name);
  });
  const ran = new Set(cases.map((c) => keyOf(c.file, c.name)));
  const all = [
    ...lines,
    ...missing(t, cases, ran),
  ];
  return {
    failed: all.filter((l) => l.startsWith('- ❌')).length,
    lines: all,
    skipped: all.filter((l) => l.startsWith('- ⏭️')).length,
  };
}
