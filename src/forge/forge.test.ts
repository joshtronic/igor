import { expect, test } from 'bun:test';
import { forgeOf, hostOf } from './index.ts';

test('the host is read from ssh, scp-style and https remotes', () => {
  expect(hostOf('git@github.com:someone/repo.git')).toBe('github.com');
  expect(hostOf('ssh://git@gitlab.com:22/someone/repo.git')).toBe('gitlab.com');
  expect(hostOf('https://codeberg.org/someone/repo')).toBe('codeberg.org');
  expect(hostOf('/srv/git/repo.git')).toBeUndefined();
});

test('known hosts name their forge', () => {
  expect(forgeOf('git@github.com:someone/repo.git')).toBe('github');
  expect(forgeOf('https://gitlab.com/someone/repo.git')).toBe('gitlab');
  expect(forgeOf('https://codeberg.org/someone/repo')).toBe('forgejo');
});

test('a host Igor does not know names no forge', () => {
  expect(forgeOf('git@git.example.com:someone/repo.git')).toBeUndefined();
  expect(forgeOf('/srv/git/repo.git')).toBeUndefined();
});
