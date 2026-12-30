import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneRepo, namedRepo, originKey } from './clone.ts';
import { useGithubApp } from './github-app.ts';

afterEach(() => {
  useGithubApp(undefined);
});

test('a repo is named as owner/repo or by its GitHub URL', () => {
  const api = {
    name: 'api',
    owner: 'acme',
  };
  expect(namedRepo('acme/api')).toEqual(api);
  expect(namedRepo('https://github.com/acme/api.git')).toEqual(api);
  expect(namedRepo('git@github.com:acme/api.git')).toEqual(api);
  expect(namedRepo('./api')).toBeUndefined();
  expect(namedRepo('acme/..')).toBeUndefined();
  expect(namedRepo('https://gitlab.com/acme/api')).toBeUndefined();
});

test('the same repo has one origin key however it is cloned', () => {
  expect(originKey('git@github.com:Acme/api.git')).toBe('acme/api');
  expect(originKey('https://github.com/acme/api\n')).toBe('acme/api');
  expect(originKey('/srv/api.git')).toBe('/srv/api');
});

test('a clone the App cannot sign for says why', () => {
  useGithubApp({
    id: '1',
    key: '/no/such/key.pem',
  });
  const dest = join(mkdtempSync(join(tmpdir(), 'igor-clone-')), 'api');
  expect(
    cloneRepo(
      {
        name: 'api',
        owner: 'acme',
      },
      dest,
    ),
  ).toContain('no such file');
});
