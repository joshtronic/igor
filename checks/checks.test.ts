import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import { checks, report, runAll } from './index.ts';

function fixture(check: string, kind: string) {
  return join(import.meta.dir, 'fixtures', check, kind);
}

function run(check: string, kind: 'bad' | 'good') {
  const found = checks.find((c) => c.name === check);
  if (!found) {
    throw new IgorError('checks', `no check named ${check}`);
  }
  return found.run(fixture(check, kind));
}

async function suppressed(kind: string) {
  const result = await runAll(fixture('suppressions', kind));
  return {
    found: result.findings.map((f) => `${f.check}:${f.line}`).sort(),
    suppressions: result.suppressions,
  };
}

test('no-comments finds a line comment and a block comment', async () => {
  const findings = await run('no-comments', 'bad');
  expect(findings.map((f) => f.line)).toEqual([1, 2]);
  expect(findings.every((f) => f.file === 'x.ts')).toBe(true);
});

test('no-comments ignores // inside strings, regexes, templates', async () => {
  expect(await run('no-comments', 'good')).toEqual([]);
});

test('deps-allowlist names unapproved packages in both files', async () => {
  const findings = await run('deps-allowlist', 'bad');
  expect(findings.map((f) => `${f.file} ${f.message}`)).toEqual([
    'package.json left-pad is not an approved dependency',
    'bun.lock is-odd is not an approved dependency',
  ]);
});

test('deps-allowlist passes the approved packages', async () => {
  expect(await run('deps-allowlist', 'good')).toEqual([]);
});

test('no-new-markdown finds markdown outside the allowed files', async () => {
  const findings = await run('no-new-markdown', 'bad');
  expect(findings.map((f) => f.file)).toEqual([
    'docs/superpowers/x.md',
    'src/notes.md',
  ]);
});

test('no-new-markdown allows the README and the backlog', async () => {
  expect(await run('no-new-markdown', 'good')).toEqual([]);
});

test("import-boundaries finds an import past a feature's index", async () => {
  const findings = await run('import-boundaries', 'bad');
  expect(findings.map((f) => `${f.file}:${f.line}`)).toEqual([
    'src/a/x.ts:1',
    'src/a/x.ts:3',
  ]);
});

test('import-boundaries allows an index and the same feature', async () => {
  expect(await run('import-boundaries', 'good')).toEqual([]);
});

test('line-length finds a line over 80 characters', async () => {
  const findings = await run('line-length', 'bad');
  expect(findings.map((f) => f.line)).toEqual([1]);
});

test('line-length passes lines of 80 or fewer', async () => {
  expect(await run('line-length', 'good')).toEqual([]);
});

test('no-bare-json-parse finds JSON.parse and .json()', async () => {
  const findings = await run('no-bare-json-parse', 'bad');
  expect(findings.map((f) => f.file)).toEqual(['src/a/x.ts', 'src/a/y.ts']);
});

test('no-bare-json-parse allows JSON.parse in src/json only', async () => {
  expect(await run('no-bare-json-parse', 'good')).toEqual([]);
});

test('sql-named-params finds a ? placeholder in SQL', async () => {
  const findings = await run('sql-named-params', 'bad');
  expect(findings.map((f) => f.line)).toEqual([1]);
});

test('sql-named-params allows named params and ? in plain text', async () => {
  expect(await run('sql-named-params', 'good')).toEqual([]);
});

test('no-raw-error finds new Error outside src/errors', async () => {
  const findings = await run('no-raw-error', 'bad');
  expect(findings.map((f) => `${f.file}:${f.line}`)).toEqual(['src/a/x.ts:2']);
});

test('no-raw-error allows IgorError', async () => {
  expect(await run('no-raw-error', 'good')).toEqual([]);
});

test('no-casts finds as-casts and angle-bracket casts', async () => {
  const findings = await run('no-casts', 'bad');
  expect(findings.map((f) => f.line)).toEqual([1, 1, 2, 2]);
});

test('no-casts allows as const', async () => {
  expect(await run('no-casts', 'good')).toEqual([]);
});

test('prefer-includes finds one value compared to literals', async () => {
  const findings = await run('prefer-includes', 'bad');
  expect(findings.map((f) => f.line)).toEqual([2, 5]);
});

test('prefer-includes allows different values, includes, &&', async () => {
  expect(await run('prefer-includes', 'good')).toEqual([]);
});

test('function-blank-lines finds blank lines in bodies', async () => {
  const findings = await run('function-blank-lines', 'bad');
  expect(findings.map((f) => f.line)).toEqual([3, 8]);
});

test('function-blank-lines allows them outside bodies, strings', async () => {
  expect(await run('function-blank-lines', 'good')).toEqual([]);
});

test('an allow comment with a reason silences the next line', async () => {
  const { found, suppressions } = await suppressed('allowed');
  expect(found).toEqual(['no-casts:1']);
  expect(suppressions).toEqual([
    { check: 'no-casts', file: 'x.ts', line: 4, reason: 'needed for the test' },
  ]);
});

test('an allow comment that silences nothing is a finding', async () => {
  expect((await suppressed('unused')).found).toEqual(['suppressions:1']);
});

test('an allow comment without a reason silences nothing', async () => {
  expect((await suppressed('no-reason')).found).toEqual([
    'no-casts:2',
    'no-comments:1',
  ]);
});

test('sorted-type-members finds members out of order', async () => {
  const findings = await run('sorted-type-members', 'bad');
  expect(findings.map((f) => `${f.line} ${f.message}`)).toEqual([
    '1 members out of order; expected id, name',
    '2 members out of order; expected b, a?',
    '3 members out of order; expected a, b',
    '4 members out of order; expected a, b',
  ]);
});

test('sorted-type-members allows required, then optional, A to Z', async () => {
  expect(await run('sorted-type-members', 'good')).toEqual([]);
});

const castMessage = 'cast; narrow the type instead, or allow it with a reason';

test('the report prints allows, fails on findings', async () => {
  const result = await runAll(fixture('suppressions', 'allowed'));
  expect(report(result)).toEqual({
    code: 1,
    stderr: [`x.ts:1 no-casts: ${castMessage}`],
    stdout: ['allowed x.ts:4 no-casts: needed for the test'],
  });
});

test('the report passes when nothing is found', () => {
  expect(report({ findings: [], suppressions: [] }).code).toBe(0);
});
