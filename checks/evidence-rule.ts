import type { TestRun } from './evidence-run.ts';
import { run } from './evidence-run.ts';
import type { TestChanges, Touched } from './evidence-tests.ts';
import { label } from './evidence-tests.ts';

export type Rule = 'none' | 'strict' | 'unchanged';

type Outcome = 'fail' | 'none' | 'pass' | 'skip';

export type Breach = {
  summary: string;
  text: string;
};

const broken: Record<Rule, Outcome[]> = {
  none: [],
  strict: [
    'pass',
    'skip',
  ],
  unchanged: [
    'fail',
    'none',
    'skip',
  ],
};

const typed = /^(\w+)(\([^)]*\))?!?:/;

const same = [
  'refactor',
  'style',
  'perf',
];

export function prRule(subjects: string[]): Rule {
  const types = subjects
    .filter((s) => !s.startsWith('Merge '))
    .map((s) => typed.exec(s)?.[1] ?? '');
  if (
    types.some((t) =>
      [
        'feat',
        'fix',
      ].includes(t),
    )
  ) {
    return 'strict';
  }
  const isSame = types.length > 0 && types.every((t) => same.includes(t));
  return isSame ? 'unchanged' : 'none';
}

export function commitRule(root: string, base: string): Rule {
  const log = run(root, [
    'git',
    'log',
    '--format=%s',
    '--no-merges',
    `${base}..HEAD`,
  ]).out;
  return prRule(log.split('\n').filter(Boolean));
}

type Results = Pick<TestRun, 'cases' | 'timedOutAfter'>;

function outcomeOf(touched: Touched, results: Results): Outcome {
  const result = results.cases.find(
    (r) => r.file === touched.file && r.name === touched.name,
  );
  if (!result) {
    return results.timedOutAfter === undefined ? 'fail' : 'none';
  }
  if (result.skipped) {
    return 'skip';
  }
  return result.passed ? 'pass' : 'fail';
}

function words(rule: Rule, found: Outcome[]): string[] {
  if (rule === 'strict') {
    return [
      found.includes('skip') ? 'pass or skip' : 'pass',
      'feat/fix',
      'fail',
    ];
  }
  return [
    found.every((o) => o === 'fail') ? 'fail' : "don't pass",
    'refactor/style/perf',
    'pass',
  ];
}

export function breach(
  rule: Rule,
  changes: TestChanges,
  results: Results,
): Breach | undefined {
  const held = changes.touched.filter(
    (x) => x.renamedFrom === undefined && (rule === 'strict' || !x.isChanged),
  );
  const bad = held
    .map((touched) => ({
      touched,
      found: outcomeOf(touched, results),
    }))
    .filter(({ found }) => broken[rule].includes(found));
  if (bad.length === 0) {
    return undefined;
  }
  const [verb, kinds, must] = words(
    rule,
    bad.map((b) => b.found),
  );
  const names = bad.map((b) => `- ${label(b.touched)}`).join('\n');
  const of = `${bad.length} of ${held.length} ${verb} before the change`;
  return {
    summary: `⚠️ ${of}; a ${kinds} PR's tests should ${must} first`,
    text:
      `⚠️ A ${kinds} PR's new and changed tests should ${must} before the`
      + ` change. These do not:\n\n${names}`,
  };
}
