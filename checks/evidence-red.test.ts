import { afterAll, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { evidence } from './evidence.ts';
import { fixedAdd, gate, libRepo, section, stage } from './testing/evidence.ts';
import {
  git,
  removeScratchRepos,
  scratchRepo,
} from './testing/scratch-repo.ts';

afterAll(removeScratchRepos);

test('red runs the changed tests on the base, showing why', async () => {
  const { base, dir } = await fixedAdd();
  const red = section(await evidence(dir, base, gate), '🔴 Red');
  expect(red).toContain(`before the change (\`${base.slice(0, 7)}\`)`);
  expect(red).toContain('`bun test math.test.ts` → exit 1 ❌');
  expect(red).toContain('- ❌ add <sums>');
  expect(red).toContain('Expected: 3');
});

test('red that passes at the base gets a warning', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'same.test.ts':
      "import { test } from 'bun:test';\ntest('same', () => {});\n",
  });
  git(dir, 'commit', '-q', '-m', 'test: same');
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
  const { base, dir } = await libRepo();
  await stage(dir, {
    'lib.test.ts':
      "import { b } from './lib.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('b', () => b);\n",
    'lib.ts': 'export const a = 1;\nexport const b = 2;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: b');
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
  await stage(dir, { 'old-helper.ts': 'export const helper = 1;\n' });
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
