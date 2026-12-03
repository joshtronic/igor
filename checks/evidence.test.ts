import { afterAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { evidence } from './evidence.ts';
import { git, removeScratchRepos, scratchRepo } from './scratch-repo.ts';

afterAll(removeScratchRepos);

const gate = ['sh', '-c', 'echo " 9 pass"; echo noise'];

async function stage(
  dir: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await Bun.write(join(dir, file), text);
  }
  git(dir, 'add', '.');
}

async function fixedAdd(): Promise<{ base: string; dir: string }> {
  const dir = scratchRepo();
  await stage(dir, {
    'math.ts':
      'export function add(a: number, b: number): number {\n'
      + '  return a - b;\n}\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: add');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'math.test.ts':
      "import { expect, test } from 'bun:test';\n"
      + "import { add } from './math.ts';\n"
      + "test('add <sums>', () => expect(add(1, 2)).toBe(3));\n",
    'math.ts':
      'export function add(a: number, b: number): number {\n'
      + '  return a + b;\n}\n',
  });
  git(dir, 'commit', '-q', '-m', 'fix: add sums');
  return { base, dir };
}

test('evidence runs new tests at the base, then on the branch', async () => {
  const { base, dir } = await fixedAdd();
  const [, , red = '', green = ''] = evidence(dir, base, gate).split(/^### /m);
  expect(red).toContain('bun test math.test.ts` → exit 1');
  expect(red).toContain('(fail) add <sums>');
  expect(green).toContain('bun test math.test.ts` → exit 0');
  expect(green).toContain('(pass) add <sums>');
  expect(green).not.toMatch(/\[[\d.]+ms\]/);
});

test('evidence lists the commits and keeps the gate summary', async () => {
  const { base, dir } = await fixedAdd();
  const out = evidence(dir, base, gate);
  expect(out).toMatch(/^### Commits\n\n```\n[0-9a-f]{7,} fix: add sums\n```/);
  expect(out).toContain('`sh -c echo " 9 pass"; echo noise` → exit 0');
  expect(out).toContain(' 9 pass');
  expect(out).not.toContain('noise\n');
});

test('evidence says so when no test files changed', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, { 'notes.txt': 'hi\n' });
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  expect(evidence(dir, base, gate)).toContain('No test files changed.');
});

test('a failing gate shows the end of its output, not a summary', async () => {
  const { base, dir } = await fixedAdd();
  const failing = ['sh', '-c', 'echo "src/a.ts:3:1 broken"; exit 1'];
  expect(evidence(dir, base, failing)).toContain(
    '→ exit 1\n\n```\nsrc/a.ts:3:1 broken\n```',
  );
});

test('a named base shows as a commit, and temp paths are dropped', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'fresh.test.ts':
      "import { fresh } from './fresh.ts';\n"
      + "import { test } from 'bun:test';\n"
      + "test('fresh', () => fresh());\n",
    'fresh.ts': 'export function fresh(): void {}\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: fresh');
  const out = evidence(dir, 'HEAD~1', gate);
  expect(out).toMatch(/### Red: changed tests on [0-9a-f]{7}\n/);
  expect(out).toContain("Cannot find module './fresh.ts' from 'fresh.test.ts'");
  expect(out).not.toContain('igor-evidence-');
});
