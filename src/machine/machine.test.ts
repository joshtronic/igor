import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { readGithubApp, readPermissions, writePermissions } from './index.ts';

function configDir(): string {
  return join(mkdtempSync(join(tmpdir(), 'igor-machine-')), 'config');
}

test('a machine with no config runs in auto', () => {
  expect(readPermissions(configDir())).toBe('auto');
});

test('the mode written is the mode read back', () => {
  const dir = configDir();
  writePermissions(dir, 'dangerous');
  expect(readPermissions(dir)).toBe('dangerous');
  writePermissions(dir, 'auto');
  expect(readPermissions(dir)).toBe('auto');
});

test('writing the mode keeps the rest of the config', () => {
  const dir = configDir();
  writePermissions(dir, 'auto');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"other":1,"permissions":"auto"}');
  writePermissions(dir, 'dangerous');
  expect(parseJson(readFileSync(file, 'utf8'), file)).toEqual({
    other: 1,
    permissions: 'dangerous',
  });
});

test('an unknown mode in the config is refused', () => {
  const dir = configDir();
  writePermissions(dir, 'auto');
  writeFileSync(join(dir, 'config.json'), '{"permissions":"yolo"}');
  expect(() => readPermissions(dir)).toThrow(
    'permissions must be auto or dangerous, not yolo',
  );
});

test('a config that is not an object is refused', () => {
  const dir = configDir();
  writePermissions(dir, 'auto');
  writeFileSync(join(dir, 'config.json'), '[]');
  expect(() => readPermissions(dir)).toThrow('must hold a JSON object');
});

test('the GitHub App is read from the config, if there is one', () => {
  const dir = configDir();
  expect(readGithubApp(dir)).toBeUndefined();
  writePermissions(dir, 'auto');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"githubApp":{"id":"123","key":"/keys/app.pem"}}');
  expect(readGithubApp(dir)).toEqual({
    id: '123',
    key: '/keys/app.pem',
  });
  writeFileSync(file, '{"githubApp":{"id":123}}');
  expect(() => readGithubApp(dir)).toThrow('githubApp must be');
});
