import type { TestRun } from './evidence-run.ts';
import { isTest, run } from './evidence-run.ts';
import { caseLine } from './evidence-text.ts';
import type { TestCode } from './test-code.ts';
import { checkKey, sharedChecks, testsIn } from './test-code.ts';

type Touched = {
  file: string;
  isChanged: boolean;
  name: string;
  renamedFrom?: string;
};

type Named = {
  file: string;
  name: string;
};

type Moved = {
  check: string;
  from: string;
  into: string;
};

export type TestChanges = {
  existing: Set<string>;
  moved: Moved[];
  removed: Named[];
  touched: Touched[];
};

type Tests = Map<string, TestCode>;

const renameAt = 0.5;

export type Listed = {
  failed: number;
  lines: string[];
  skipped: number;
};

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
    moved: [],
    removed: [],
    touched: [],
  };
  for (const file of files) {
    const before = testsIn(
      run(root, [
        'git',
        'show',
        `${base}:${file}`,
      ]).out,
    );
    const after = testsIn(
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
  before: Tests,
  after: Tests,
): void {
  const added: Touched[] = [];
  for (const [name, code] of after) {
    const was = before.get(name);
    if (was?.text === code.text) {
      result.existing.add(keyOf(file, name));
      continue;
    }
    const x = {
      file,
      name,
      isChanged: was !== undefined,
    };
    result.touched.push(x);
    if (!was) {
      added.push(x);
    }
  }
  const gone = [
    ...before.keys(),
  ].filter((name) => !after.has(name));
  for (const name of gone) {
    const into = renamed(before, after, name, added);
    if (into) {
      into.renamedFrom = name;
    } else {
      result.removed.push({
        file,
        name,
      });
    }
  }
  result.moved.push(...moves(before, after, result.touched));
}

function renamed(
  before: Tests,
  after: Tests,
  name: string,
  added: Touched[],
): Touched | undefined {
  const old = before.get(name);
  let best: Touched | undefined;
  let top = renameAt;
  for (const x of added.filter((a) => a.renamedFrom === undefined)) {
    const code = after.get(x.name);
    const score = old && code ? sharedChecks(old, code) : 0;
    if (score > top) {
      best = x;
      top = score;
    }
  }
  return best;
}

function moves(before: Tests, after: Tests, touched: Touched[]): Moved[] {
  const partner = new Map(
    touched.map((x) => [
      x.renamedFrom ?? x.name,
      x.name,
    ]),
  );
  const found: Moved[] = [];
  for (const [from, code] of before) {
    const own = new Set(
      (after.get(partner.get(from) ?? from)?.checks ?? []).map(checkKey),
    );
    for (const check of code.checks.filter((c) => !own.has(checkKey(c)))) {
      const into = [
        ...after,
      ].find(([name, other]) => {
        const had = before.get(name)?.checks.map(checkKey) ?? [];
        const keys = other.checks.map(checkKey);
        return keys.includes(checkKey(check)) && !had.includes(checkKey(check));
      });
      if (into) {
        found.push({
          check,
          from,
          into: into[0],
        });
      }
    }
  }
  return found;
}

export function testCount(t: TestChanges): string {
  const changed = t.touched.filter((x) => x.isChanged).length;
  const renames = t.touched.filter((x) => x.renamedFrom).length;
  const counts = [
    `${t.touched.length - changed - renames} added`,
    `${changed} changed`,
    `${renames} renamed`,
    `${t.removed.length} removed`,
  ];
  return counts.join(', ');
}

function label(x: Touched): string {
  if (x.renamedFrom) {
    return `${x.name} (renamed from "${x.renamedFrom}")`;
  }
  return x.isChanged ? `${x.name} (changed)` : x.name;
}

function shortened(check: string): string {
  return check.length > 100 ? `${check.slice(0, 99)}…` : check;
}

export function movedList(t: TestChanges): string {
  if (t.moved.length === 0) {
    return '';
  }
  const lines = t.moved.map(
    (m) => `- \`${shortened(m.check)}\` from "${m.from}" into "${m.into}"`,
  );
  return `↪ Checks that moved to another test:\n\n${lines.join('\n')}`;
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

type Results = Pick<TestRun, 'cases' | 'timedOutAfter'>;

function missing(t: TestChanges, results: Results, ran: Set<string>): string[] {
  const { cases } = results;
  return t.touched
    .filter((x) => !ran.has(keyOf(x.file, x.name)))
    .map((x) => {
      if (results.timedOutAfter !== undefined) {
        return `- ⚠️ ${label(x)} (no result: the test run timed out)`;
      }
      const hasRun = cases.some((c) => c.file === x.file);
      const why = hasRun
        ? 'did not run'
        : 'did not run: its file failed to load';
      return `- ❌ ${label(x)} (${why})`;
    });
}

export function listed(t: TestChanges, results: Results): Listed {
  const { cases } = results;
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
    ...missing(t, results, ran),
  ];
  return {
    failed: all.filter((l) => l.startsWith('- ❌')).length,
    lines: all,
    skipped: all.filter((l) => l.startsWith('- ⏭️')).length,
  };
}
