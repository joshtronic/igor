import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseJson } from '../../src/json/index.ts';
import rows from './cases.json';

type Counts = {
  correct: number;
  total: number;
};

type Report = Counts & {
  byLens: Record<string, Counts>;
  falseAlarms: number;
  missedDefects: number;
  misses: string[];
  wrongCategory: number;
};

export const cases = rows.map((row) => {
  const [id, lens, contract, code, expected] = row;
  assert(typeof id === 'string' && typeof lens === 'string');
  assert(Array.isArray(contract) && typeof code === 'string');
  assert(typeof expected === 'string');
  return {
    code,
    expected,
    id,
    lens,
    contract: contract.join(' '),
  };
});

const labels = [
  'clean',
  'missing-value',
  'mutation',
  'access-scope',
  'data-exposure',
  'repository-policy',
];

export function prompt(): string {
  return [
    'Review each snippet against its stated contract and lens only.',
    'Use clean if correct. Otherwise classify the primary defect.',
    'Return only a JSON object mapping every case ID to one label.',
    `Labels: ${labels.join(', ')}`,
    JSON.stringify(
      cases.map(({ id, lens, contract, code }) => ({
        code,
        contract,
        id,
        lens,
      })),
    ),
  ].join('\n');
}

function predictions(answers: unknown): object {
  if (
    !answers
    || typeof answers !== 'object'
    || Array.isArray(answers)
    || Object.keys(answers).length !== cases.length
  ) {
    assert.fail('Expected exactly one prediction per case');
  }
  return answers;
}

export function grade(value: unknown): Report {
  const answers = predictions(value);
  const byLens: Record<string, Counts> = {};
  const misses: string[] = [];
  let falseAlarms = 0,
    missedDefects = 0,
    wrongCategory = 0;
  for (const { id, lens, expected } of cases) {
    const actual: unknown = Reflect.get(answers, id);
    if (
      !Object.hasOwn(answers, id)
      || typeof actual !== 'string'
      || !labels.includes(actual)
    ) {
      assert.fail(`Missing or invalid prediction for ${id}`);
    }
    byLens[lens] ??= {
      correct: 0,
      total: 0,
    };
    const row = byLens[lens];
    row.total += 1;
    if (actual === expected) {
      row.correct += 1;
      continue;
    }
    misses.push(id);
    if (expected === 'clean') {
      falseAlarms += 1;
    } else if (actual === 'clean') {
      missedDefects += 1;
    } else {
      wrongCategory += 1;
    }
  }
  return {
    byLens,
    falseAlarms,
    missedDefects,
    misses,
    wrongCategory,
    correct: cases.length - misses.length,
    total: cases.length,
  };
}

export function reports(files: string[]): string[] {
  if (files.length === 0) {
    return [
      prompt(),
    ];
  }
  return files.map((file) => {
    const report = grade(parseJson(readFileSync(file, 'utf8'), file));
    return JSON.stringify({
      file,
      ...report,
    });
  });
}

if (import.meta.main) {
  console.log(reports(process.argv.slice(2)).join('\n'));
}
