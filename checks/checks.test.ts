import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import type { Finding } from './files.ts';
import { checks, report, runAll } from './index.ts';

function fixture(...parts: string[]): string {
  return join(import.meta.dir, 'fixtures', ...parts);
}

async function run(check: string, dir = check): Promise<Finding[]> {
  const found = checks.find((c) => c.name === check);
  if (!found) {
    throw new IgorError('checks', `no check named ${check}`);
  }
  return found.run(fixture(dir));
}

async function lines(check: string): Promise<string[]> {
  return (await run(check)).map((f) => `${f.file}:${f.line}`).sort();
}

test('no-comments finds comments, not // inside strings', async () => {
  expect(await lines('no-comments')).toEqual([
    'block-and-line.ts:1',
    'block-and-line.ts:2',
  ]);
});

test('deps-allowlist names unapproved packages in both files', async () => {
  const findings = await run('deps-allowlist', 'deps-allowlist/bad');
  expect(findings.map((f) => `${f.file} ${f.message}`)).toEqual([
    'package.json left-pad is not an approved dependency',
    'bun.lock is-odd is not an approved dependency',
  ]);
});

test('deps-allowlist passes the approved packages', async () => {
  expect(await run('deps-allowlist', 'deps-allowlist/good')).toEqual([]);
});

test('file-types finds types, bare files, markdown not listed', async () => {
  expect(await lines('file-types')).toEqual([
    'NOTES:1',
    'docs/guide.rst:1',
    'docs/intro.markdown:1',
    'docs/spec.md:1',
    'src/briefs/extra.md:1',
    'src/notes.md:1',
    'src/notes.txt:1',
  ]);
});

test("import-boundaries finds imports past a feature's index", async () => {
  expect(await lines('import-boundaries')).toEqual([
    'src/caller/reaches-in.ts:1',
    'src/caller/reaches-in.ts:3',
  ]);
});

test('line-length finds a line over 80 characters', async () => {
  expect(await lines('line-length')).toEqual([
    'over-80.ts:1',
  ]);
});

test('no-bare-json-parse allows JSON.parse in src/json only', async () => {
  expect(await lines('no-bare-json-parse')).toEqual([
    'src/a/file-json.ts:2',
    'src/a/json-parse.ts:1',
  ]);
});

test('sql-named-params finds a ? placeholder in SQL only', async () => {
  expect(await lines('sql-named-params')).toEqual([
    'question-mark.ts:1',
  ]);
});

test('filler-test-names finds filler words in test names', async () => {
  expect(await lines('filler-test-names')).toEqual([
    'names.ts:3',
    'names.ts:5',
    'names.ts:7',
  ]);
});

test('no-raw-error finds new Error outside src/errors', async () => {
  expect(await lines('no-raw-error')).toEqual([
    'src/a/raw-error.ts:2',
  ]);
});

test('caught-errors finds a catch that drops its error', async () => {
  expect(await lines('caught-errors')).toEqual([
    'swallowed.ts:12',
    'swallowed.ts:4',
  ]);
});

test('no-finally finds finally, not using', async () => {
  expect(await lines('no-finally')).toEqual([
    'cleanup.ts:2',
  ]);
});

test('no-casts finds both cast forms, not as const', async () => {
  expect(await lines('no-casts')).toEqual([
    'angle-bracket.ts:1',
    'angle-bracket.ts:1',
    'as-cast.ts:1',
    'as-cast.ts:1',
  ]);
});

test('prefer-includes finds one value compared to literals', async () => {
  expect(await lines('prefer-includes')).toEqual([
    'mixed-chain.ts:2',
    'two-literals.ts:2',
  ]);
});

test('function-blank-lines finds blank lines in bodies only', async () => {
  expect(await lines('function-blank-lines')).toEqual([
    'in-arrow.ts:3',
    'in-function.ts:3',
  ]);
});

test('top-level-blank-lines finds statements that touch', async () => {
  expect(await lines('top-level-blank-lines')).toEqual([
    'after-imports.ts:2',
    'touching.ts:2',
  ]);
});

test('file-names finds names under three characters', async () => {
  expect(await lines('file-names')).toEqual([
    'src/ab.ts:1',
    'x.ts:1',
  ]);
});

test('no-clones finds copies, and only exact ones in tests', async () => {
  expect(await lines('no-clones')).toEqual([
    'renamed-copy.ts:1',
    'second.test.ts:1',
  ]);
});

test('boolean-names finds boolean functions without a prefix', async () => {
  expect(await lines('boolean-names')).toEqual([
    'async-answer.ts:1',
    'class-method.ts:2',
    'lowercase-after.ts:1',
    'type-guard.ts:1',
    'unprefixed.ts:1',
  ]);
});

test('one-letter-names covers members; counters and pairs pass', async () => {
  expect(await lines('one-letter-names')).toEqual([
    'refused.ts:1',
    'refused.ts:15',
    'refused.ts:15',
    'refused.ts:16',
    'refused.ts:2',
    'refused.ts:23',
    'refused.ts:28',
    'refused.ts:31',
    'refused.ts:32',
    'refused.ts:39',
    'refused.ts:43',
    'refused.ts:43',
    'refused.ts:48',
    'refused.ts:52',
    'refused.ts:56',
    'refused.ts:6',
    'refused.ts:9',
  ]);
});

test('sorted-type-members finds members out of order', async () => {
  const findings = await run('sorted-type-members');
  expect(findings.map((f) => `${f.file}:${f.line} ${f.message}`)).toEqual([
    'interface.ts:1 members out of order; expected a, b',
    'nested.ts:1 members out of order; expected a, b',
    'optional-first.ts:1 members out of order; expected b, a?',
    'unsorted.ts:1 members out of order; expected id, name',
  ]);
});

test('sorted-object-keys wants shorthand first, then A-Z', async () => {
  const findings = await run('sorted-object-keys');
  expect(findings.map((f) => `${f.file}:${f.line} ${f.message}`)).toEqual([
    'after-spread.ts:3 keys out of order; expected b, a',
    'longhand-first.ts:2 keys out of order; expected a, b',
    'nested.ts:2 keys out of order; expected c, d',
    'unsorted-shorthand.ts:3 keys out of order; expected a, b',
    'unsorted.ts:1 keys out of order; expected a, b',
  ]);
});

test('allow comments suppress with a reason, and must suppress', async () => {
  const result = await runAll(fixture('suppressions'));
  const found = result.findings.map((f) => `${f.file}:${f.line} ${f.check}`);
  expect(found.sort()).toEqual([
    'allowed.ts:1 no-casts',
    'no-reason.ts:1 no-comments',
    'no-reason.ts:2 no-casts',
    'unused.ts:1 suppressions',
  ]);
  expect(result.suppressions).toEqual([
    {
      check: 'no-casts',
      file: 'allowed.ts',
      line: 4,
      reason: 'needed for the test',
    },
  ]);
});

test('the report prints allows, fails on findings', () => {
  const finding = {
    check: 'c',
    file: 'f.ts',
    line: 1,
    message: 'm',
  };
  const allowed = {
    check: 'c',
    file: 'f.ts',
    line: 3,
    reason: 'r',
  };
  expect(
    report({
      findings: [
        finding,
      ],
      suppressions: [
        allowed,
      ],
    }),
  ).toEqual({
    code: 1,
    stderr: [
      'f.ts:1 c: m',
    ],
    stdout: [
      'allowed f.ts:3 c: r',
    ],
  });
});

test('the report passes when nothing is found', () => {
  expect(
    report({
      findings: [],
      suppressions: [],
    }).code,
  ).toBe(0);
});

test('array patterns reject consecutive skips', async () => {
  expect(await lines('no-unreadable-array-destructuring')).toEqual([
    'examples.ts:2',
    'examples.ts:3',
    'examples.ts:5',
    'examples.ts:6',
    'examples.ts:7',
    'examples.ts:9',
  ]);
});

test('exports keep their names across module boundaries', async () => {
  expect(await lines('no-export-aliases')).toEqual([
    'examples.ts:1',
    'examples.ts:2',
    'examples.ts:3',
    'examples.ts:9',
  ]);
});
