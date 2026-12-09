import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { printedFailures, runTests } from './evidence-run.ts';
import { fullSuite } from './evidence-testing.ts';
import { listed } from './evidence-tests.ts';
import { outcome } from './evidence-text.ts';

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
    3000,
  );
  expect(ran.timedOutAfter).toBe(3000);
  expect(ran.cases).toEqual([
    {
      file: 'a.test.ts',
      name: 'fails',
      passed: false,
      skipped: false,
    },
  ]);
});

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
      timedOutAfter: 600000,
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
      timedOutAfter: 600000,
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
  const part = fullSuite(dir, new Map(), runTests(dir, [], true, 3000));
  expect(part.summary).toBe(
    '❌ timed out after 3s: 0 passed, 1 failed, 0 skipped',
  );
});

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
