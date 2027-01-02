import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { configFile, scratchRepo, writeAgents } from '../testing/index.ts';
import { projectWarnings } from './index.ts';

const configDir = mkdtempSync(join(tmpdir(), 'igor-config-'));

function file(repo: string): string {
  return configFile(repo, configDir);
}

function project(gates?: object): string {
  const repo = scratchRepo();
  const home = join(configDir, 'projects', basename(repo));
  mkdirSync(home, {
    recursive: true,
  });
  writeFileSync(
    join(home, 'config.json'),
    JSON.stringify({
      forge: 'github',
      ...(gates
        ? {
            gates,
          }
        : {}),
      repo,
    }),
  );
  return repo;
}

test('AGENTS.md does not affect project warnings', () => {
  const repo = project({
    tests: 'make test',
  });
  writeAgents(repo, [
    'tests: false',
  ]);
  expect(projectWarnings(repo, configDir)).toEqual([]);
});

test('config gates with no tests warn', () => {
  const repo = project({
    lint: 'make lint',
  });
  expect(projectWarnings(repo, configDir)).toEqual([
    `${file(repo)} has no tests gate, so nothing shows a change works; `
      + 'add one',
  ]);
});
