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
    const touched = {
      file,
      name,
      isChanged: was !== undefined,
    };
    result.touched.push(touched);
    if (!was) {
      added.push(touched);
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
  for (const touched of added.filter((a) => a.renamedFrom === undefined)) {
    const code = after.get(touched.name);
    const score = old && code ? sharedChecks(old, code) : 0;
    if (score > top) {
      best = touched;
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

export function testCount(changes: TestChanges): string {
  const changed = changes.touched.filter((x) => x.isChanged).length;
  const renames = changes.touched.filter((x) => x.renamedFrom).length;
  const counts = [
    `${changes.touched.length - changed - renames} added`,
    `${changed} changed`,
    `${renames} renamed`,
    `${changes.removed.length} removed`,
  ];
  return counts.join(', ');
}

function label(touched: Touched): string {
  if (touched.renamedFrom) {
    return `${touched.name} (renamed from "${touched.renamedFrom}")`;
  }
  return touched.isChanged ? `${touched.name} (changed)` : touched.name;
}

function shortened(check: string): string {
  return check.length > 100 ? `${check.slice(0, 99)}…` : check;
}

export function movedList(changes: TestChanges): string {
  if (changes.moved.length === 0) {
    return '';
  }
  const lines = changes.moved.map(
    (m) => `- \`${shortened(m.check)}\` from "${m.from}" into "${m.into}"`,
  );
  return `↪ Checks that moved to another test:\n\n${lines.join('\n')}`;
}

function namesIn(changes: TestChanges, file: string): string[] {
  return [
    ...changes.touched.filter((x) => x.file === file).map(label),
    ...changes.removed
      .filter((x) => x.file === file)
      .map((x) => `${x.name} (removed)`),
  ];
}

export function testList(changes: TestChanges): string {
  const files = [
    ...new Set(
      [
        ...changes.touched,
        ...changes.removed,
      ].map((x) => x.file),
    ),
  ];
  return files
    .map((f) => {
      const names = namesIn(changes, f).map((n) => `- ${n}`);
      return `**${f}**\n\n${names.join('\n')}`;
    })
    .join('\n\n');
}

type Results = Pick<TestRun, 'cases' | 'timedOutAfter'>;

function missing(
  changes: TestChanges,
  results: Results,
  ran: Set<string>,
): string[] {
  const { cases } = results;
  return changes.touched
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

export function listed(changes: TestChanges, results: Results): Listed {
  const { cases } = results;
  const byKey = new Map(
    changes.touched.map((x) => [
      keyOf(x.file, x.name),
      x,
    ]),
  );
  const shown = cases.filter(
    (c) => !(c.passed && changes.existing.has(keyOf(c.file, c.name))),
  );
  const lines = shown.map((c) => {
    const touched = byKey.get(keyOf(c.file, c.name));
    const name = touched ? label(touched) : c.name;
    return caseLine(c, name);
  });
  const ran = new Set(cases.map((c) => keyOf(c.file, c.name)));
  const all = [
    ...lines,
    ...missing(changes, results, ran),
  ];
  return {
    failed: all.filter((l) => l.startsWith('- ❌')).length,
    lines: all,
    skipped: all.filter((l) => l.startsWith('- ⏭️')).length,
  };
}
