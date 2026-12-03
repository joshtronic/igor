import { afterAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { fixStaged } from './fix.ts';
import {
  git,
  removeScratchRepos,
  scratchRepo,
} from './testing/scratch-repo.ts';

afterAll(removeScratchRepos);

async function write(dir: string, file: string, text: string): Promise<void> {
  await Bun.write(join(dir, file), text);
}

test('fixStaged fixes fully staged files and stages the fix', async () => {
  const dir = scratchRepo();
  await write(dir, 'messy.ts', 'export const a = {b:1}\n');
  await write(dir, 'notes.txt', 'left   alone\n');
  git(dir, 'add', '.');
  expect(fixStaged(dir)).toEqual(['messy.ts']);
  expect(git(dir, 'diff', '--name-only')).toBe('');
  expect(git(dir, 'show', ':messy.ts')).not.toContain('{b:1}');
  expect(fixStaged(dir)).toEqual([]);
});

test('fixStaged leaves a partly staged file to the check', async () => {
  const dir = scratchRepo();
  await write(dir, 'messy.ts', 'export const a = {b:1}\n');
  git(dir, 'add', '.');
  await write(dir, 'messy.ts', 'export const a = {b:2}\n');
  expect(fixStaged(dir)).toEqual([]);
  expect(await Bun.file(join(dir, 'messy.ts')).text()).toContain('{b:2}');
});

test('fixStaged does nothing with nothing staged', () => {
  expect(fixStaged(scratchRepo())).toEqual([]);
});
