import { expect, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { addedLines } from './added-lines.ts';
import { isTestFile, testsIn } from './test-files.ts';

test('test files are named the way each language names them', () => {
  const named = [
    'src/a.test.ts',
    'web/a.spec.js',
    'pkg/a_test.go',
    'lib/a_spec.rb',
    'app/test_a.py',
    'tests/a.py',
    'spec/a.rb',
    'src/__tests__/a.jsx',
    'src/test/java/AppTest.java',
    'Sources/AppTests.swift',
  ];
  expect(named.filter(isTestFile)).toEqual(named);
});

test('code that only mentions a test is not a test file', () => {
  expect(
    [
      'src/latest.ts',
      'src/contest/a.ts',
      'src/testing.go',
      'src/Testament.java',
    ].filter(isTestFile),
  ).toEqual([]);
});

test('testsIn splits added tests from changed ones and skips deleted', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'old.test.ts'), 'old\n');
  writeFileSync(join(repo, 'gone.test.ts'), 'gone\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'old.test.ts'), 'changed\n');
  writeFileSync(join(repo, 'new.test.ts'), 'new\n');
  writeFileSync(join(repo, 'code.ts'), 'code\n');
  rmSync(join(repo, 'gone.test.ts'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'feature');
  expect(testsIn(repo, 'main', 'feature')).toEqual({
    added: [
      'new.test.ts',
    ],
    touched: [
      'new.test.ts',
      'old.test.ts',
    ],
  });
});

test('addedLines names each line the change adds, per file', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'a.ts'), 'one\ntwo\nthree\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'a.ts'), 'one\n2\nthree\nfour\nfive\n');
  writeFileSync(join(repo, 'b.ts'), 'b\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'feature');
  expect(addedLines(repo, 'main', 'feature')).toEqual(
    new Map([
      [
        'a.ts',
        [
          2,
          4,
          5,
        ],
      ],
      [
        'b.ts',
        [
          1,
        ],
      ],
    ]),
  );
});
