import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { commitSteps, relatedTests, stagedGate } from './commit-gate.ts';
import { fixtureGate } from './testing/gate.ts';

const tests = new Map([
  [
    'src/a/a.test.ts',
    "import { a } from './a.ts';\n",
  ],
  [
    'src/b/b.test.ts',
    "import { a } from '../a/index.ts';\nimport { b } from './b';\n",
  ],
  [
    'src/c/c.test.ts',
    "import { c } from './c.ts';\n",
  ],
]);

test('a staged module brings the tests that import it', () => {
  expect(
    relatedTests(
      [
        'src/a/a.ts',
      ],
      tests,
    ),
  ).toEqual([
    'src/a/a.test.ts',
  ]);
  expect(
    relatedTests(
      [
        'src/b/b.ts',
        'src/a/index.ts',
      ],
      tests,
    ),
  ).toEqual([
    'src/b/b.test.ts',
  ]);
});

test('a staged test runs itself, and unrelated files run nothing', () => {
  expect(
    relatedTests(
      [
        'src/c/c.test.ts',
        'README.md',
      ],
      tests,
    ),
  ).toEqual([
    'src/c/c.test.ts',
  ]);
  expect(
    relatedTests(
      [
        'README.md',
      ],
      tests,
    ),
  ).toEqual([]);
});

const pkg = JSON.stringify({
  scripts: {
    check: 'bun run types && bun run lint && bun run test',
  },
});

test('the commit gate swaps the full suite for the related tests', () => {
  expect(
    commitSteps(pkg, [
      'src/a/a.test.ts',
    ]),
  ).toEqual([
    [
      'bun',
      'run',
      'types',
    ],
    [
      'bun',
      'run',
      'lint',
    ],
    [
      'bun',
      'test',
      '--timeout=30000',
      'src/a/a.test.ts',
    ],
  ]);
  expect(commitSteps(pkg, [])).toHaveLength(2);
});

test('the staged gate runs the tests related to what is staged', async () => {
  const dir = scratchRepo();
  await Bun.write(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: {
        check: 'true && bun run test',
      },
    }),
  );
  await Bun.write(join(dir, 'm.ts'), 'export const m = 1;\n');
  await Bun.write(
    join(dir, 'm.test.ts'),
    "import { expect, test } from 'bun:test';\n"
      + "import { m } from './m.ts';\n"
      + "test('m', () => expect(m).toBe(2));\n",
  );
  git(dir, 'add', '.');
  const broken = fixtureGate(dir);
  expect(broken.code).not.toBe(0);
  expect(broken.out).toContain('(fail) m');
  await Bun.write(join(dir, 'm.ts'), 'export const m = 2;\n');
  git(dir, 'add', '.');
  expect(stagedGate(dir)).toBe(0);
});
