import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  configFile,
  scratchRepo,
  writeAgents,
  writeConfigFile,
} from '../testing/index.ts';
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
      + `in ${file(repo)}`,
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
    `AGENTS.md's gates differ from ${file(repo)}, which Igor runs: `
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

test('config gates with no tests warn', () => {
  const repo = project({
    lint: 'make lint',
  });
  expect(projectWarnings(repo, configDir)).toEqual([
    `${file(repo)} has no tests gate, so nothing shows a change works; `
      + 'add one',
  ]);
});

test('a repo config says init moves it, and both rules count', () => {
  const repo = scratchRepo();
  writeConfigFile(repo, '{"forge":"github","gates":{"tests":"true"}}');
  expect(projectWarnings(repo, configDir)).toEqual([
    `${configFile(repo)} keeps this project's config in the repo; `
      + `igor init ${repo} moves it onto this machine`,
  ]);
  const local = project({
    tests: 'make test',
  });
  const rules = join(configDir, 'projects', basename(local), 'AGENTS.md');
  writeFileSync(rules, '- a rule\n'.repeat(201));
  expect(projectWarnings(local, configDir)).toEqual([
    `${rules} is 201 lines, over 200; every agent reads all of it on `
      + 'every run',
  ]);
});
