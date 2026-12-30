import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { readGithubApp, readMode, writeMode } from './index.ts';

function configDir(): string {
  return join(mkdtempSync(join(tmpdir(), 'igor-machine-')), 'config');
}

test('a machine with no config runs in personal mode', () => {
  expect(readMode(configDir())).toBe('personal');
});

test('the setting written is the setting read back', () => {
  const dir = configDir();
  writeMode(dir, 'server');
  expect(readMode(dir)).toBe('server');
  writeMode(dir, 'personal');
  expect(readMode(dir)).toBe('personal');
});

test('writing a setting keeps the rest of the config', () => {
  const dir = configDir();
  writeMode(dir, 'personal');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"other":1,"mode":"personal"}');
  writeMode(dir, 'server');
  expect(parseJson(readFileSync(file, 'utf8'), file)).toEqual({
    mode: 'server',
    other: 1,
  });
});

test('an unknown setting value in the config is refused', () => {
  const dir = configDir();
  writeMode(dir, 'personal');
  writeFileSync(join(dir, 'config.json'), '{"mode":"yolo"}');
  expect(() => readMode(dir)).toThrow('mode must be');
});

test('a config that is not an object is refused', () => {
  const dir = configDir();
  writeMode(dir, 'personal');
  writeFileSync(join(dir, 'config.json'), '[]');
  expect(() => readMode(dir)).toThrow('must hold a JSON object');
});

test('the GitHub App is read from the config, if there is one', () => {
  const dir = configDir();
  expect(readGithubApp(dir)).toBeUndefined();
  writeMode(dir, 'personal');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"githubApp":{"id":"123","key":"/keys/app.pem"}}');
  expect(readGithubApp(dir)).toEqual({
    id: '123',
    key: '/keys/app.pem',
  });
  writeFileSync(file, '{"githubApp":{"id":123}}');
  expect(() => readGithubApp(dir)).toThrow('githubApp must be');
});
