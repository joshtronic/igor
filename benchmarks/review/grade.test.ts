import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../../src/json/index.ts';
import { cases, grade, prompt, reports } from './grade.ts';

const key = Object.fromEntries(
  cases.map(({ id, expected }) => [
    id,
    expected,
  ]),
);

test('the prompt includes all snippets without the answer field', () => {
  const rows = parseJson(prompt().split('\n').at(-1) ?? '[]', 'prompt');
  assert(Array.isArray(rows));
  expect(rows).toHaveLength(12);
  expect(new Set(rows.map((r) => r.id)).size).toBe(12);
  for (const row of rows) {
    expect(Object.keys(row)).toEqual([
      'code',
      'contract',
      'id',
      'lens',
    ]);
  }
});

test('the reference is perfect across the three lenses', () => {
  const report = grade(key);
  expect(report.correct).toBe(12);
  for (const row of Object.values(report.byLens)) {
    expect(row).toEqual({
      correct: 4,
      total: 4,
    });
  }
});

test('always passing misses six defects', () => {
  const clean = Object.fromEntries(
    cases.map(({ id }) => [
      id,
      'clean',
    ]),
  );
  expect(grade(clean)).toMatchObject({
    correct: 6,
    falseAlarms: 0,
    missedDefects: 6,
  });
});

test('always flagging penalizes false alarms and wrong diagnoses', () => {
  const flags = Object.fromEntries(
    cases.map(({ id }) => [
      id,
      'mutation',
    ]),
  );
  expect(grade(flags)).toMatchObject({
    falseAlarms: 6,
    missedDefects: 0,
    wrongCategory: 5,
  });
});

test('invalid, extra or incomplete responses cannot earn a score', () => {
  for (const invalid of [
    null,
    [],
    {},
    {
      ...key,
      extra: 'clean',
    },
    {
      ...key,
      r01: 'maybe',
    },
  ]) {
    expect(() => grade(invalid)).toThrow();
  }
});

test('without answers the CLI prints the prompt', () => {
  expect(reports([])).toEqual([
    prompt(),
  ]);
});

test('the CLI rejects a case list as an answer sheet', () => {
  expect(() =>
    reports([
      `${import.meta.dir}/cases.json`,
    ]),
  ).toThrow();
});

test('the CLI grades each response file in argument order', () => {
  using cleanup = new DisposableStack();
  const dir = mkdtempSync(join(tmpdir(), 'review-'));
  cleanup.defer(() =>
    rmSync(dir, {
      force: true,
      recursive: true,
    }),
  );
  const file = join(dir, 'answers.json');
  writeFileSync(file, JSON.stringify(key));
  const [line] = reports([
    file,
  ]);
  expect(parseJson(line ?? '', 'report')).toMatchObject({
    file,
    correct: 12,
  });
});
