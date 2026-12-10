import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidence, gateSteps } from './evidence.ts';
import { checks } from './index.ts';
import { fixedAdd, gate, section, stage } from './testing/evidence.ts';

test('evidence opens with its heading, then an overview', async () => {
  const { base, dir } = await fixedAdd();
  const out = await evidence(dir, base, gate);
  expect(out).toMatch(
    /^## Evidence\n\nOn `[0-9a-f]{7}`\.\n\n\| Section \| Result \|\n/,
  );
  expect(section(out, 'Commits')).toMatch(/^Commits\n\n- `[0-9a-f]{7}` fix: /);
});

test('the overview has a row per section, linked to it', async () => {
  const count = checks.length;
  const { base, dir } = await fixedAdd();
  const out = await evidence(dir, base, gate);
  for (const row of [
    '| [Commits](#evidence-commits) | 1 commit |',
    '| [Size](#evidence-size) | 2 files changed, +4 −1 (1 test file) |',
    '| [Dependencies](#evidence-dependencies) | no changes |',
    '| [Callers of changed exports](#evidence-callers) | '
      + '1 export, 0 callers outside the diff |',
    '| [Suppressions added](#evidence-suppressions) | none |',
    '| [Briefs changed](#evidence-briefs) | none |',
    '| [Tests](#evidence-tests) | 1 added, 0 changed, 0 renamed, 0 removed |',
    '| [Red](#evidence-red) | ❌ 1 of 1 fail before the change, 0 skipped |',
    '| [Green](#evidence-green) | ✅ 1 of 1 pass, 0 skipped |',
    '| [Full suite](#evidence-full-suite) | ✅ 1 passed, 0 failed, 0 skipped |',
    '| [Gate](#evidence-gate) | ✅ 1 of 1 steps pass |',
    `| [Checks](#evidence-checks) | ❌ ${count - 2} of ${count} pass, `
      + '2 findings |',
  ]) {
    expect(out).toContain(row);
  }
  expect(out).toMatch(/\| \[First uses\]\(#evidence-first-uses\) \| \d+ \|/);
  for (const anchor of [
    'commits',
    'size',
    'dependencies',
    'first-uses',
    'callers',
    'suppressions',
    'briefs',
    'tests',
    'red',
    'green',
    'full-suite',
    'gate',
    'checks',
  ]) {
    expect(out).toContain(`<a name="evidence-${anchor}"></a>`);
  }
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
  expect(full).toContain('✅ 1 passed, 0 failed, 0 skipped');
  expect(full).toContain('<details><summary>All tests</summary>');
  expect(full).toContain('**math.test.ts**\n\n- ✅ add <sums>');
});

test('the gate is a table with a row per step', async () => {
  const { base, dir } = await fixedAdd();
  const steps = [
    [
      'sh',
      '-c',
      'echo fine',
    ],
    [
      'sh',
      '-c',
      'echo broke; exit 1',
    ],
  ];
  const out = section(await evidence(dir, base, steps), 'Gate');
  expect(out).toContain('| Step | Result |');
  expect(out).toContain('| `sh -c echo fine` | ✅ |');
  expect(out).toContain('| `sh -c echo broke; exit 1` | ❌ exit 1 |');
  expect(out).toContain('```\nbroke\n```');
});

function scripts(dir: string, coverage: string): Promise<number> {
  return Bun.write(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: {
        coverage,
        test: 'exit 7',
      },
    }),
  );
}

test('the gate takes the suite from the full suite run', async () => {
  const { base, dir } = await fixedAdd();
  const steps = [
    [
      'bun',
      'run',
      'test',
    ],
  ];
  await scripts(dir, 'echo covered');
  const out = section(await evidence(dir, base, steps), 'Gate');
  expect(out).toContain('| `bun run test` | ✅ |');
  await scripts(dir, 'echo below; exit 3');
  const low = section(await evidence(dir, base, steps), 'Gate');
  expect(low).toContain('| `bun run test` | ❌ exit 3 |');
  expect(low).toContain('below');
});

test('evidence says so when no test files changed', async () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'notes.txt': 'hi\n',
  });
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  expect(await evidence(dir, base, gate)).toContain('No test files changed.');
});

test('gateSteps reads the check script from package.json', () => {
  const json = JSON.stringify({
    scripts: {
      check: 'bun run a && bun run b',
    },
  });
  expect(gateSteps(json)).toEqual([
    [
      'bun',
      'run',
      'a',
    ],
    [
      'bun',
      'run',
      'b',
    ],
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
  function deps(packages: Record<string, string>): string {
    return JSON.stringify({
      devDependencies: packages,
    });
  }
  await stage(dir, {
    'package.json': deps({
      a: '1.0.0',
      c: '3.0.0',
    }),
  });
  git(dir, 'commit', '-q', '-m', 'chore: deps');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'package.json': deps({
      a: '1.1.0',
      b: '2.0.0',
    }),
  });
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
  await stage(dir, {
    'checks/coverage-baseline.json': '{ "lines": 90 }\n',
  });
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

test('a lock file and a pure rename add nothing to the size', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'notes.txt': 'one\ntwo\n',
  });
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'bun.lock': 'a\nb\nc\n',
  });
  git(dir, 'mv', 'notes.txt', 'readme.txt');
  git(dir, 'commit', '-q', '-m', 'chore: move notes');
  const changes = section(await evidence(dir, base, gate), 'Changes');
  expect(changes).toContain('📏 1 files changed, +0 −0 (0 test files)');
});
