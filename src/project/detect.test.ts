import { expect, test } from 'bun:test';
import { git, scratchRepo } from '../testing/index.ts';
import { originOf } from './detect.ts';

test('the origin names its host and the forge it runs', () => {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', 'git@gitlab.com:someone/repo.git');
  expect(originOf(repo)).toEqual({
    forge: 'gitlab',
    host: 'gitlab.com',
  });
});

test('an unknown host has no forge, and no origin has no answer', () => {
  const repo = scratchRepo();
  expect(originOf(repo)).toBeUndefined();
  git(repo, 'remote', 'add', 'origin', 'https://git.example.org/me/repo');
  expect(originOf(repo)).toEqual({
    forge: undefined,
    host: 'git.example.org',
  });
});
