import { expect, test } from 'bun:test';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidence } from './evidence.ts';
import { change, gate, section, stage } from './testing/evidence.ts';

const head = "import { expect, test } from 'bun:test';\n";

function math(add: string, mul: string): string {
  const signature = '(a: number, b: number): number';
  return (
    `export function add${signature} {\n  return ${add};\n}\n`
    + `export function mul${signature} {\n  return ${mul};\n}\n`
  );
}

const mulTest =
  "import { mul } from './math.ts';\n"
  + "test('mul works', () => expect(mul(2, 3)).toBe(6));\n";

const addTest =
  "import { add } from './math.ts';\n"
  + "test('add sums', () => expect(add(1, 2)).toBe(3));\n";

async function fixAdd(mul = 'a * b'): Promise<string> {
  const { base, dir } = await change(
    {
      'math.test.ts': `${head}${mulTest}`,
      'math.ts': math('a - b', 'a * b'),
    },
    {
      'math.test.ts': `${head}${mulTest}${addTest}`,
      'math.ts': math('a + b', mul),
    },
  );
  return evidence(dir, base, gate);
}

test('testing opens with the tests added, changed and removed', async () => {
  const { base, dir } = await change(
    {
      'a.test.ts':
        `${head}test('gone', () => expect([1]).toHaveLength(1));\n`
        + "test('kept', () => expect(1).toBe(1));\n",
    },
    {
      'a.test.ts':
        `${head}test('kept', () => expect(2).toBe(2));\n`
        + "test('new', () => expect('a').toMatch(/a/));\n",
    },
  );
  expect(section(await evidence(dir, base, gate), 'Testing')).toContain(
    '🧮 Tests: 1 added, 1 changed, 0 renamed, 1 removed\n\n'
      + '**a.test.ts**\n\n- kept (changed)\n- new\n- gone (removed)',
  );
});

test('red lists only new and changed tests', async () => {
  const red = section(await fixAdd(), '🔴 Red');
  expect(red).toContain('- ❌ add sums');
  expect(red).not.toContain('mul works');
  expect(red).not.toContain('existing');
});

test('green lists only new and changed tests', async () => {
  const green = section(await fixAdd(), '🟢 Green');
  expect(green).toContain('- ✅ add sums');
  expect(green).not.toContain('mul works');
  expect(green).not.toContain('existing');
});

test('an existing test that fails is always listed', async () => {
  const green = section(await fixAdd('a / b'), '🟢 Green');
  expect(green).toContain('- ❌ mul works');
  expect(green).not.toContain('existing');
});

test('a new test whose file cannot load shows it did not run', async () => {
  const { base, dir } = await change(
    {
      'a.ts': 'export const a = 1;\n',
    },
    {
      'x.test.ts':
        `${head}import { x } from './x.ts';\n`
        + "test('x works', () => expect(x).toBe(1));\n",
      'x.ts': 'export const x = 1;\n',
    },
  );
  expect(section(await evidence(dir, base, gate), '🔴 Red')).toContain(
    '- ❌ x works (did not run: its file failed to load)',
  );
});

test('a changed test is marked changed in red and green', async () => {
  const { base, dir } = await change(
    {
      'a.test.ts': `${head}test('same name', () => expect(1).toBe(1));\n`,
    },
    {
      'a.test.ts': `${head}test('same name', () => expect(2).toBe(2));\n`,
    },
  );
  const out = await evidence(dir, base, gate);
  expect(section(out, '🔴 Red')).toContain('- ✅ same name (changed)');
  expect(section(out, '🟢 Green')).toContain('- ✅ same name (changed)');
});

test('a new test that is skipped shows as skipped, not passed', async () => {
  const { base, dir } = await change(
    {
      'a.test.ts': `${head}test('old', () => expect(1).toBe(1));\n`,
    },
    {
      'a.test.ts':
        `${head}test('old', () => expect(1).toBe(1));\n`
        + "test.skip('not yet', () => expect(1).toBe(2));\n",
    },
  );
  const out = await evidence(dir, base, gate);
  expect(section(out, '🟢 Green')).toContain('- ⏭️ not yet (skipped)');
  expect(out).toContain(
    '| [Green](#evidence-green) | ⚠️ 0 of 1 pass, 1 skipped |',
  );
  expect(section(out, '🧪 Full suite')).toContain(
    '✅ 1 passed, 0 failed, 1 skipped',
  );
});

test('a new test that never registers shows it did not run', async () => {
  const { base, dir } = await change(
    {
      'a.test.ts': `${head}test('old', () => expect(1).toBe(1));\n`,
    },
    {
      'a.test.ts':
        `${head}test('old', () => expect(1).toBe(1));\n`
        + "if (process.env.NEVER) {\n  test('hidden', () => {});\n}\n",
    },
  );
  expect(section(await evidence(dir, base, gate), '🟢 Green')).toContain(
    '- ❌ hidden (did not run)',
  );
});

const sums = '() => {\n  expect(1 + 2).toBe(3);\n  expect(2 + 2).toBe(4);\n}';

function testOf(name: string, ...checks: string[]): string {
  const body = checks.map((c) => `  ${c}\n`).join('');
  return `test('${name}', () => {\n${body}});\n`;
}

async function testing(before: string, after: string): Promise<string> {
  const { base, dir } = await change(
    {
      'a.test.ts': `${head}${before}`,
    },
    {
      'a.test.ts': `${head}${after}`,
    },
  );
  return section(await evidence(dir, base, gate), 'Testing');
}

test('a renamed test is listed as renamed, not added and removed', async () => {
  const out = await testing(
    `test('old name', ${sums});\n`,
    `test('new name', ${sums});\n`,
  );
  expect(out).toContain('🧮 Tests: 0 added, 0 changed, 1 renamed, 0 removed');
  expect(out).toContain('- new name (renamed from "old name")');
});

test('unrelated tests are not taken for a rename', async () => {
  const out = await testing(
    `test('old name', ${sums});\n`,
    "test('new name', () => expect('a').toMatch(/a/));\n",
  );
  expect(out).toContain('1 added, 0 changed, 0 renamed, 1 removed');
});

test('a check that moved into another test is called out', async () => {
  const out = await testing(
    testOf('one', 'expect(1).toBe(1);', 'expect(2).toBe(2);')
      + testOf('two', 'expect(3).toBe(3);'),
    testOf('one', 'expect(1).toBe(1);')
      + testOf('two', 'expect(3).toBe(3);', 'expect(2).toBe(2);'),
  );
  expect(out).toContain(
    '↪ Checks that moved to another test:\n\n'
      + '- `expect(2).toBe(2);` from "one" into "two"',
  );
});

test('tests that share setup but not checks are not a rename', async () => {
  const out = await testing(
    testOf('old name', "expect(source().act('push')).toBe('TODO');"),
    testOf('new name', "expect(source().act('open')).toBe('elsewhere');"),
  );
  expect(out).toContain('1 added, 0 changed, 0 renamed, 1 removed');
});

test('a test that keeps only half its checks is not a rename', async () => {
  const out = await testing(
    testOf('both', 'expect(1).toBe(1);', 'expect(2).toBe(2);'),
    testOf('first', 'expect(1).toBe(1);', 'expect(9).toBe(9);'),
  );
  expect(out).toContain('1 added, 0 changed, 0 renamed, 1 removed');
  expect(out).toContain('- `expect(1).toBe(1);` from "both" into "first"');
});

test('tests in a renamed file are not taken for new ones', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'old.test.ts': `${head}test('kept', ${sums});\n`,
  });
  git(dir, 'commit', '-q', '-m', 'test: old');
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'mv', 'old.test.ts', 'new.test.ts');
  git(dir, 'commit', '-q', '-m', 'refactor: rename');
  const out = section(await evidence(dir, base, gate), 'Testing');
  expect(out).toContain('0 added, 0 changed, 0 renamed, 0 removed');
});
