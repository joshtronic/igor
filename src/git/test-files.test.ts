import { expect, test } from 'bun:test';
import { isTestFile } from './test-files.ts';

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
