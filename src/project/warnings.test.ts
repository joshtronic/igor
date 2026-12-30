import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configFile,
  scratchRepo,
  writeAgents,
  writeConfigFile,
} from '../testing/index.ts';
import { projectWarnings } from './index.ts';

const configDir = mkdtempSync(join(tmpdir(), 'igor-config-'));

function project(gates?: object): string {
  const repo = scratchRepo();
  writeConfigFile(
    repo,
    JSON.stringify({
      forge: 'github',
      ...(gates
        ? {
            gates,
          }
        : {}),
    }),
  );
  return repo;
}

test('a project whose gates match, or has no AGENTS.md gates, is quiet', () => {
  const repo = project({
    tests: 'make test',
  });
  expect(projectWarnings(repo, configDir)).toEqual([]);
  writeAgents(repo, [
    'tests: make test',
  ]);
  expect(projectWarnings(repo, configDir)).toEqual([]);
});

test('gates only in AGENTS.md say how to keep them in the config', () => {
  const repo = project();
  writeAgents(repo, [
    'tests: make test',
  ]);
  expect(projectWarnings(repo, configDir)).toEqual([
    `the gates come from AGENTS.md; igor init ${repo} keeps them `
      + `in ${configFile(repo)}`,
  ]);
});

test('drift names each role that differs, and which one runs', () => {
  const repo = project({
    lint: 'make lint',
    tests: 'make test',
  });
  writeAgents(repo, [
    'tests: bun test',
    'types: tsc',
  ]);
  expect(projectWarnings(repo, configDir)).toEqual([
    `AGENTS.md's gates differ from ${configFile(repo)}, which Igor runs: `
      + 'lint is make lint in the config, unset in AGENTS.md; '
      + 'types is unset in the config, tsc in AGENTS.md; '
      + 'tests is make test in the config, bun test in AGENTS.md',
  ]);
});

test("AGENTS.md gates that don't read, or a long file, are warned", () => {
  const repo = project({
    tests: 'make test',
  });
  writeAgents(repo, [
    'build: make',
  ]);
  const agents = join(repo, 'AGENTS.md');
  expect(projectWarnings(repo, configDir)).toEqual([
    `AGENTS.md's gates do not read: [project] ${agents}: `
      + 'unknown gate role build',
  ]);
  writeFileSync(agents, `# Rules\n${'- a rule\n'.repeat(200)}`);
  expect(projectWarnings(repo, configDir)).toEqual([
    'AGENTS.md is 201 lines, over 200; every agent reads all of it on '
      + 'every run',
  ]);
});

test('config gates with no tests warn unless noTests is set', () => {
  const lint = {
    lint: 'make lint',
  };
  const repo = project(lint);
  expect(projectWarnings(repo, configDir)).toEqual([
    `${configFile(repo)} has no tests gate, so nothing shows a change works; `
      + 'add one, or set "noTests": true to run without',
  ]);
  writeConfigFile(
    repo,
    JSON.stringify({
      forge: 'github',
      gates: lint,
      noTests: true,
    }),
  );
  expect(projectWarnings(repo, configDir)).toEqual([]);
});
