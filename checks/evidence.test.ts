import { afterAll, expect, test } from 'bun:test';
import { evidence, gateSteps } from './evidence.ts';
import { fixedAdd, gate, section, stage } from './testing/evidence.ts';
import {
  git,
  removeScratchRepos,
  scratchRepo,
} from './testing/scratch-repo.ts';

afterAll(removeScratchRepos);

test('evidence opens with its heading, then the commits', async () => {
  const { base, dir } = await fixedAdd();
  expect(await evidence(dir, base, gate)).toMatch(
    new RegExp(
      '^## Evidence\\n\\n'
        + '### Commits\\n\\n- `[0-9a-f]{7}` fix: add sums\\n',
    ),
  );
});

test('green runs them on the branch', async () => {
  const { base, dir } = await fixedAdd();
  const green = section(await evidence(dir, base, gate), '🟢 Green');
  expect(green).toContain('`bun test math.test.ts` → exit 0 ✅');
  expect(green).toContain('- ✅ add <sums>');
});

test('the full suite gives a count and every test by file', async () => {
  const { base, dir } = await fixedAdd();
  const full = section(await evidence(dir, base, gate), '🧪 Full suite');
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
  const out = section(await evidence(dir, base, steps), 'Gate');
  expect(out).toContain('| Step | Result |');
  expect(out).toContain('| `sh -c echo fine` | ✅ |');
  expect(out).toContain('| `sh -c echo broke; exit 1` | ❌ exit 1 |');
  expect(out).toContain('```\nbroke\n```');
});

test('evidence says so when no test files changed', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, { 'notes.txt': 'hi\n' });
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  expect(await evidence(dir, base, gate)).toContain('No test files changed.');
});

test('gateSteps reads the check script from package.json', () => {
  const json = JSON.stringify({ scripts: { check: 'bun run a && bun run b' } });
  expect(gateSteps(json)).toEqual([
    ['bun', 'run', 'a'],
    ['bun', 'run', 'b'],
  ]);
  expect(() => gateSteps('{}')).toThrow('package.json has no check script');
});

test('changes give the diff size, dependencies and suppressions', async () => {
  const { base, dir } = await fixedAdd();
  const changes = section(await evidence(dir, base, gate), 'Changes');
  expect(changes).toContain('📏 2 files changed, +4 −1 (1 test file)');
  expect(changes).toContain('📦 Dependencies: no changes');
  expect(changes).toContain('🙈 Suppressions added: none');
});

test('dependency changes list what was added, bumped, removed', async () => {
  const dir = scratchRepo();
  function deps(d: Record<string, string>): string {
    return JSON.stringify({ devDependencies: d });
  }
  await stage(dir, { 'package.json': deps({ a: '1.0.0', c: '3.0.0' }) });
  git(dir, 'commit', '-q', '-m', 'chore: deps');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, { 'package.json': deps({ a: '1.1.0', b: '2.0.0' }) });
  git(dir, 'commit', '-q', '-m', 'chore: more deps');
  expect(await evidence(dir, base, gate)).toContain(
    '📦 Dependencies:\n\n- 🔁 `a` 1.0.0 → 1.1.0\n- ➕ `b` 2.0.0\n- ➖ `c` 3.0.0',
  );
});

test('a suppression the branch adds is listed with its reason', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'cast.ts':
      '// allow no-casts: needed here\nexport const x = 1 as number;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: cast');
  expect(await evidence(dir, base, gate)).toContain(
    '🙈 Suppressions added:\n\n- `cast.ts:2` no-casts: needed here',
  );
});

test('the full suite shows coverage and changed lines covered', async () => {
  const { base, dir } = await fixedAdd();
  await stage(dir, { 'checks/coverage-baseline.json': '{ "lines": 90 }\n' });
  git(dir, 'commit', '-q', '-m', 'chore: baseline');
  const full = section(await evidence(dir, base, gate), '🧪 Full suite');
  expect(full).toContain('📈 Coverage 100% (baseline 90%, +10)');
  expect(full).toContain(
    '🎯 Changed lines covered: 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 100% (1/1)',
  );
});

test('the gate lists every check, collapsed', async () => {
  const { base, dir } = await fixedAdd();
  const out = section(await evidence(dir, base, gate), 'Gate');
  expect(out).toContain('<details><summary>Checks</summary>');
  expect(out).toContain('- ✅ no-comments');
  expect(out).toContain('- ❌ commit-messages (1)');
});

test('red shows a missing export, not just an exit code', async () => {
  const dir = scratchRepo();
  await stage(dir, { 'lib.ts': 'export const a = 1;\n' });
  git(dir, 'commit', '-q', '-m', 'feat: lib');
  const base = git(dir, 'rev-parse', 'HEAD');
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
