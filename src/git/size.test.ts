import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { changedLines } from './index.ts';

test('changed lines count new files and leave lock files out', () => {
  const repo = scratchRepo();
  const base = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(repo, 'new.txt'), 'a\nb\nc\n');
  writeFileSync(join(repo, 'package-lock.json'), 'x\ny\n');
  expect(changedLines(repo, base)).toBe(3);
});
