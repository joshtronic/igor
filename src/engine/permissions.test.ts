import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { claudeEngine, engineSettings } from './claude.ts';
import type { RunRequest } from './index.ts';

function request(): RunRequest {
  const dir = mkdtempSync(join(tmpdir(), 'igor-engine-'));
  return {
    allowHosts: [],
    brief: 'brief',
    context: 'context',
    cut: {
      command: 'igor hook --item 7',
    },
    cwd: dir,
    logPath: join(dir, 'run.log'),
    maxTurns: 3,
    schema: {},
    step: 'build',
    timeoutMs: 5_000,
  };
}

test('auto runs accept edits; dangerous runs bypass permissions', () => {
  const req = request();
  expect(engineSettings(req, 'auto').permissions.defaultMode).toBe(
    'acceptEdits',
  );
  expect(engineSettings(req, 'dangerous').permissions.defaultMode).toBe(
    'bypassPermissions',
  );
});

test('both modes keep the same sandbox and hooks', () => {
  const req = request();
  const auto = engineSettings(req, 'auto');
  const dangerous = engineSettings(req, 'dangerous');
  expect(dangerous.sandbox).toEqual(auto.sandbox);
  expect(dangerous.hooks).toEqual(auto.hooks);
  expect(dangerous.permissions.blockWritesOutsideWorkingDirectories).toBe(true);
});

test('the engine writes the mode it was given into the settings', async () => {
  const req = request();
  const seen = join(req.cwd, 'seen');
  const dir = mkdtempSync(join(tmpdir(), 'igor-bin-'));
  const bin = join(dir, 'claude');
  const settings = 'while [ "$1" != --settings ]; do shift; done';
  writeFileSync(bin, `#!/bin/sh\n${settings}\ncat "$2" > '${seen}'\n`);
  chmodSync(bin, 0o755);
  const token = join(dir, 'token');
  writeFileSync(token, 'tok\n');
  chmodSync(token, 0o600);
  await claudeEngine({
    claudeBin: bin,
    permissions: 'dangerous',
    tokenFile: token,
  }).run(req);
  expect(parseJson(readFileSync(seen, 'utf8'), seen)).toMatchObject({
    permissions: {
      defaultMode: 'bypassPermissions',
    },
  });
});
