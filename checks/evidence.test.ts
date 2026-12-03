import { afterAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { evidence, gateSteps } from './evidence.ts';
import { git, removeScratchRepos, scratchRepo } from './scratch-repo.ts';

afterAll(removeScratchRepos);

const gate = [['sh', '-c', 'echo fine']];

async function stage(
  dir: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await Bun.write(join(dir, file), text);
  }
  git(dir, 'add', '.');
}

function addSource(sign: string): string {
  return (
    'export function add(a: number, b: number): number {\n'
    + `  return a ${sign} b;\n}\n`
  );
}

async function fixedAdd(): Promise<{ base: string; dir: string }> {
  const dir = scratchRepo();
  await stage(dir, { 'math.ts': addSource('-') });
  git(dir, 'commit', '-q', '-m', 'feat: add');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'math.test.ts':
      "import { expect, test } from 'bun:test';\n"
      + "import { add } from './math.ts';\n"
      + "test('add <sums>', () => expect(add(1, 2)).toBe(3));\n",
    'math.ts': addSource('+'),
  });
  git(dir, 'commit', '-q', '-m', 'fix: add sums');
  return { base, dir };
}

function section(out: string, heading: string): string {
  return out.split(/^#+ /m).find((s) => s.startsWith(heading)) ?? '';
}

test('evidence opens with a rule, a heading and the commits', async () => {
  const { base, dir } = await fixedAdd();
  expect(evidence(dir, base, gate)).toMatch(
    /^---\n\n## Evidence\n\n### Commits\n\n- `[0-9a-f]{7}` fix: add sums\n/,
  );
});

test('red runs the changed tests on the base, showing why', async () => {
  const { base, dir } = await fixedAdd();
  const red = section(evidence(dir, base, gate), '🔴 Red');
  expect(red).toContain(`before the change (\`${base.slice(0, 7)}\`)`);
  expect(red).toContain('`bun test math.test.ts` → exit 1 ❌');
  expect(red).toContain('- ❌ add <sums>');
  expect(red).toContain('Expected: 3');
});

test('green runs them on the branch', async () => {
  const { base, dir } = await fixedAdd();
  const green = section(evidence(dir, base, gate), '🟢 Green');
  expect(green).toContain('`bun test math.test.ts` → exit 0 ✅');
  expect(green).toContain('- ✅ add <sums>');
});

test('the full suite gives a count and every test by file', async () => {
  const { base, dir } = await fixedAdd();
  const full = section(evidence(dir, base, gate), '🧪 Full suite');
  expect(full).toContain('✅ 1 passed, 0 failed');
  expect(full).toContain('<details><summary>All tests</summary>');
  expect(full).toContain('**math.test.ts**\n\n- ✅ add <sums>');
});

test('the gate is a table with a row per step', async () => {
  const { base, dir } = await fixedAdd();
  const steps = [
    ['sh', '-c', 'echo fine'],
    ['sh', '-c', 'echo broke; exit 1'],
  ];
  const out = section(evidence(dir, base, steps), 'Gate');
  expect(out).toContain('| Step | Result |');
  expect(out).toContain('| `sh -c echo fine` | ✅ |');
  expect(out).toContain('| `sh -c echo broke; exit 1` | ❌ exit 1 |');
  expect(out).toContain('```\nbroke\n```');
});

test('red that passes at the base gets a warning', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'same.test.ts':
      "import { test } from 'bun:test';\ntest('same', () => {});\n",
  });
  git(dir, 'commit', '-q', '-m', 'test: same');
  expect(section(evidence(dir, base, gate), '🔴 Red')).toContain(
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
  const out = evidence(dir, 'HEAD~1', gate);
  expect(out).toMatch(/before the change \(`[0-9a-f]{7}`\)/);
  expect(out).toContain("Cannot find module './fresh.ts' from 'fresh.test.ts'");
  expect(out).not.toContain('igor-evidence-');
  expect(out).not.toContain('\n\n\n');
});

test('evidence says so when no test files changed', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, { 'notes.txt': 'hi\n' });
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  expect(evidence(dir, base, gate)).toContain('No test files changed.');
});

test('gateSteps reads the check script from package.json', () => {
  const json = JSON.stringify({ scripts: { check: 'bun run a && bun run b' } });
  expect(gateSteps(json)).toEqual([
    ['bun', 'run', 'a'],
    ['bun', 'run', 'b'],
  ]);
  expect(() => gateSteps('{}')).toThrow('package.json has no check script');
});
