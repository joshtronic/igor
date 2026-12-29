import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { readGithubApp, readRules, writeRules } from './index.ts';

function configDir(): string {
  return join(mkdtempSync(join(tmpdir(), 'igor-machine-')), 'config');
}

test('a machine with no config keeps rules in the repo', () => {
  expect(readRules(configDir())).toBe('repo');
});

test('the setting written is the setting read back', () => {
  const dir = configDir();
  writeRules(dir, 'local');
  expect(readRules(dir)).toBe('local');
  writeRules(dir, 'repo');
  expect(readRules(dir)).toBe('repo');
});

test('writing a setting keeps the rest of the config', () => {
  const dir = configDir();
  writeRules(dir, 'repo');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"other":1,"rules":"repo"}');
  writeRules(dir, 'local');
  expect(parseJson(readFileSync(file, 'utf8'), file)).toEqual({
    other: 1,
    rules: 'local',
  });
});

test('an unknown setting value in the config is refused', () => {
  const dir = configDir();
  writeRules(dir, 'repo');
  writeFileSync(join(dir, 'config.json'), '{"rules":"yolo"}');
  expect(() => readRules(dir)).toThrow('rules must be repo or local, not yolo');
});

test('a config that is not an object is refused', () => {
  const dir = configDir();
  writeRules(dir, 'repo');
  writeFileSync(join(dir, 'config.json'), '[]');
  expect(() => readRules(dir)).toThrow('must hold a JSON object');
});

test('the GitHub App is read from the config, if there is one', () => {
  const dir = configDir();
  expect(readGithubApp(dir)).toBeUndefined();
  writeRules(dir, 'repo');
  const file = join(dir, 'config.json');
  writeFileSync(file, '{"githubApp":{"id":"123","key":"/keys/app.pem"}}');
  expect(readGithubApp(dir)).toEqual({
    id: '123',
    key: '/keys/app.pem',
  });
  writeFileSync(file, '{"githubApp":{"id":123}}');
  expect(() => readGithubApp(dir)).toThrow('githubApp must be');
});
