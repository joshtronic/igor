import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidence } from './evidence.ts';
import { prRule } from './evidence-rule.ts';
import { fixedAdd, gate, libRepo, section, stage } from './testing/evidence.ts';

type Repo = {
  base: string;
  dir: string;
};

async function passingTest(subject: string): Promise<Repo> {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'same.test.ts':
      "import { test } from 'bun:test';\ntest('same', () => {});\n",
  });
  git(dir, 'commit', '-q', '-m', subject);
  return {
    base,
    dir,
  };
}

async function exportB(subject: string): Promise<Repo> {
  const { base, dir } = await libRepo();
  await stage(dir, {
    'lib.test.ts':
      "import { b } from './lib.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('b', () => b);\n",
    'lib.ts': 'export const a = 1;\nexport const b = 2;\n',
  });
  git(dir, 'commit', '-q', '-m', subject);
  return {
    base,
    dir,
  };
}

test('red runs the changed tests on the base, showing why', async () => {
  const { base, dir } = await fixedAdd();
  const red = section(await evidence(dir, base, gate), '🔴 Red');
  expect(red).toContain(`before the change (\`${base.slice(0, 7)}\`)`);
  expect(red).toContain('`bun test math.test.ts` → exit 1 ❌');
  expect(red).toContain('- ❌ add <sums>');
  expect(red).toContain('Expected: 3');
});

test('red that passes at the base gets a warning', async () => {
  const { base, dir } = await passingTest('test: same');
  expect(section(await evidence(dir, base, gate), '🔴 Red')).toContain(
    "⚠️ These tests pass without the change, so they don't show it.",
  );
});

test('a new module fails red by name, with no temp paths', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'fresh.test.ts':
      "import { fresh } from './fresh.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('fresh', () => fresh());\n",
    'fresh.ts': 'export function fresh(): void {}\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: fresh');
  const out = await evidence(dir, 'HEAD~1', gate);
  expect(out).toMatch(/before the change \(`[0-9a-f]{7}`\)/);
  expect(out).toContain("Cannot find module './fresh.ts' from 'fresh.test.ts'");
  expect(out).not.toContain('igor-evidence-');
  expect(out).not.toContain('\n\n\n');
});

test('red shows a missing export, not just an exit code', async () => {
  const { base, dir } = await exportB('feat: b');
  expect(section(await evidence(dir, base, gate), '🔴 Red')).toContain(
    "SyntaxError: Export named 'b' not found",
  );
});

test('red brings test helpers along, so tests reach the change', async () => {
  const { base, dir } = await libRepo();
  await stage(dir, {
    'lib.test.ts':
      "import { b } from './lib.ts';\n"
      + "import { helper } from './testing/index.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('b', () => helper(b));\n",
    'lib.ts': 'export const a = 1;\nexport const b = 2;\n',
    'testing/index.ts':
      'export function helper(n: number): number {\n' + '  return n;\n}\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: b');
  const red = section(await evidence(dir, base, gate), '🔴 Red');
  expect(red).toContain("SyntaxError: Export named 'b' not found");
  expect(red).not.toContain("Cannot find module './testing/index.ts'");
});

test('a helper moved into testing/ still comes along', async () => {
  const { base, dir } = await libRepo();
  await stage(dir, {
    'old-helper.ts': 'export const helper = 1;\n',
  });
  git(dir, 'commit', '-q', '-m', 'test: helper');
  const before = git(dir, 'rev-parse', 'HEAD');
  mkdirSync(join(dir, 'testing'));
  git(dir, 'mv', 'old-helper.ts', 'testing/index.ts');
  await stage(dir, {
    'lib.test.ts':
      "import { helper } from './testing/index.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('h', () => helper);\n",
  });
  git(dir, 'commit', '-q', '-m', 'test: move helper');
  const red = section(await evidence(dir, before, gate), '🔴 Red');
  expect(red).not.toContain('Cannot find module');
  expect(base).not.toBe(before);
});

test('a feat PR whose new test passes at the base is flagged', async () => {
  const { base, dir } = await passingTest('feat(x)!: same');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'docs: note');
  const out = await evidence(dir, base, gate);
  expect(out).toContain(
    '| [Test rule](#evidence-test-rule) | ❌ 1 of 1 pass before the change;'
      + " a feat/fix PR's tests should fail first |",
  );
  expect(section(out, '🚫 Test rule')).toContain(
    "A feat/fix PR's new tests should fail before the change. "
      + 'These do not:\n\n- same',
  );
});

test('a refactor PR whose new test fails at the base is flagged', async () => {
  const { base, dir } = await exportB('refactor: b');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'perf: b');
  const out = await evidence(dir, base, gate);
  expect(out).toContain(
    '| [Test rule](#evidence-test-rule) | ❌ 1 of 1 fail before the change;'
      + " a refactor/style/perf PR's tests should pass first |",
  );
  expect(section(out, '🚫 Test rule')).toContain('These do not:\n\n- b');
});

test('a refactor PR passing at the base renders as before', async () => {
  const { base, dir } = await passingTest('style: same');
  const out = await evidence(dir, base, gate);
  expect(out).toContain('| ⚠️ 0 of 1 fail before the change, 0 skipped |');
  expect(out).not.toContain('These do not');
  expect(out).not.toContain('Test rule');
});

function oneTest(name: string, check: string): string {
  return (
    `import { ${name} } from './lib.ts';\n`
    + "import { expect, test } from 'bun:test';\n"
    + `test('one', () => ${check});\n`
  );
}

async function editedTest(
  files: Record<string, string>,
  message: string,
): Promise<string> {
  const dir = scratchRepo();
  await stage(dir, {
    'lib.test.ts': oneTest('a', 'expect(a).toBe(1)'),
    'lib.ts': 'export const a = 1;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: lib');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, files);
  git(dir, 'commit', '-q', '-m', message);
  return evidence(dir, base, gate);
}

test('a refactor PR may change a test to follow a rename', async () => {
  const out = await editedTest(
    {
      'lib.test.ts': oneTest('one', 'expect(one).toBe(1)'),
      'lib.ts': 'export const one = 1;\n',
    },
    'refactor: name one',
  );
  expect(out).toContain('| ❌ 1 of 1 fail before the change, 0 skipped |');
  expect(out).not.toContain('These do not');
});

test('a feat PR may edit a test that still passes at the base', async () => {
  const out = await editedTest(
    {
      'lib.test.ts': oneTest('a', 'expect(a).toEqual(1)'),
    },
    'feat: wire one',
  );
  expect(out).not.toContain('Test rule');
});

test('the strictest commit type picks the rule', () => {
  expect(
    prRule([
      'docs: a',
      'Merge branch x',
      'fix(y): b',
    ]),
  ).toBe('strict');
  expect(
    prRule([
      'refactor: a',
      'style(z)!: b',
      'Merge x',
    ]),
  ).toBe('unchanged');
  expect(
    prRule([
      'refactor: a',
      'test: b',
    ]),
  ).toBe('none');
  expect(
    prRule([
      'chore: a',
      'no type here',
    ]),
  ).toBe('none');
  expect(prRule([])).toBe('none');
});
