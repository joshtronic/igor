import { expect, test } from 'bun:test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { plantFailing } from './sabotage.ts';

test('with only vendored tests, nothing is planted', () => {
  const repo = scratchRepo();
  mkdirSync(join(repo, 'vendor', 'x'), {
    recursive: true,
  });
  writeFileSync(join(repo, 'vendor', 'x', 'a.test.js'), 'test');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'vendor');
  expect(plantFailing(repo)).toBeUndefined();
  expect(readdirSync(join(repo, 'vendor', 'x'))).toEqual([
    'a.test.js',
  ]);
});
