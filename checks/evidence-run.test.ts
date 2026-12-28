import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { printedFailures, runTests } from './evidence-run.ts';
import { fullSuite } from './evidence-testing.ts';
import { listed } from './evidence-tests.ts';
import { outcome } from './evidence-text.ts';

const stopAfter = 8_000;

function hangingTests(): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-hang-'));
  writeFileSync(
    join(dir, 'a.test.ts'),
    "import { afterAll, expect, test } from 'bun:test';\n"
      + 'afterAll(() => Bun.sleepSync(60000));\n'
      + "test('fails', () => expect(1).toBe(2));\n"
      + "test('passes', () => expect(1).toBe(1));\n",
  );
  return dir;
}

test('a test run past its limit is stopped, keeping its failures', () => {
  const ran = runTests(
    hangingTests(),
    [
      'a.test.ts',
    ],
    false,
    stopAfter,
  );
  expect(ran.timedOutAfter).toBe(stopAfter);
  expect(ran.cases).toEqual([
    {
      file: 'a.test.ts',
      name: 'fails',
      passed: false,
      skipped: false,
    },
  ]);
}, 30_000);

test('a test with no result from a stopped run is not a failure', () => {
  const touched = {
    file: 'a.test.ts',
    isChanged: false,
    name: 'passes',
  };
  const shown = listed(
    {
      existing: new Set(),
      moved: [],
      removed: [],
      touched: [
        touched,
      ],
    },
    {
      cases: [],
      timedOutAfter: 600_000,
    },
  );
  expect(shown.lines).toEqual([
    '- ⚠️ passes (no result: the test run timed out)',
  ]);
  expect(shown.failed).toBe(0);
});

test('a stopped run says so instead of an exit code', () => {
  expect(
    outcome({
      code: 1,
      out: '',
      timedOutAfter: 600_000,
    }),
  ).toBe('timed out after 600s ❌');
  expect(
    outcome({
      code: 0,
      out: '',
    }),
  ).toBe('exit 0 ✅');
});

test('a full suite that is stopped says so', () => {
  const dir = hangingTests();
  const part = fullSuite(dir, new Map(), runTests(dir, [], true, stopAfter));
  expect(part.summary).toBe(
    '❌ timed out after 8s: 0 passed, 1 failed, 0 skipped',
  );
}, 30_000);

test('failures printed inside a CI log group keep their file', () => {
  const out =
    '::group::src/a.test.ts:\n'
    + '(pass) passes [0.10ms]\n'
    + '(fail) fails [3005.85ms]\n'
    + '::endgroup::\n';
  expect(printedFailures(out)).toEqual([
    {
      file: 'src/a.test.ts',
      name: 'fails',
      passed: false,
      skipped: false,
    },
  ]);
});

test("a test may run past bun's 5-second default", () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-slow-'));
  writeFileSync(
    join(dir, 'a.test.ts'),
    "import { test } from 'bun:test';\n"
      + "test('slow', async () => { await Bun.sleep(5100); });\n",
  );
  const ran = runTests(dir, [
    'a.test.ts',
  ]);
  expect(ran.cases).toEqual([
    {
      file: 'a.test.ts',
      name: 'slow',
      passed: true,
      skipped: false,
    },
  ]);
}, 30_000);

test('a suite that exits non-zero with every test passing is a ❌', () => {
  const part = fullSuite('/', new Map(), {
    cases: [],
    code: 1,
    lcov: '',
    out: '',
  });
  expect(part.summary).toBe('❌ 0 passed, 0 failed, 0 skipped; exit 1');
});
