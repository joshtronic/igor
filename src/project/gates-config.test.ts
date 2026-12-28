import { expect, test } from 'bun:test';
import {
  configFile,
  scratchRepo,
  writeAgents,
  writeConfigFile,
} from '../testing/index.ts';
import { readConfig } from './index.ts';

const goodConfig = {
  allowHosts: [],
  checks: [],
  defaultBranch: 'main',
  forge: 'github',
  workflow: 'change',
};

test('readConfig refuses gates left in the config file', () => {
  const repo = scratchRepo();
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      gates: [],
    }),
  );
  writeAgents(repo, []);
  expect(() => readConfig(repo)).toThrow(
    `${configFile(repo)}: gates moved to AGENTS.md's ## Gates section; `
      + 'remove "gates" from it',
  );
});

test('readConfig reads checks, and names a bad one', () => {
  const repo = scratchRepo();
  writeAgents(repo, []);
  const check = {
    cmd: [
      'make',
      'audit',
    ],
    name: 'audit',
  };
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      checks: [
        check,
      ],
    }),
  );
  expect(readConfig(repo).checks).toEqual([
    check,
  ]);
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      checks: [
        {
          cmd: [],
          name: 'empty',
        },
      ],
    }),
  );
  expect(() => readConfig(repo)).toThrow(`${configFile(repo)}: bad checks`);
});

test('readConfig takes the run gate apart from the gates', () => {
  const repo = scratchRepo();
  writeAgents(repo, [
    'run: bun dev',
    'tests: bun test',
  ]);
  writeConfigFile(repo, JSON.stringify(goodConfig));
  const cfg = readConfig(repo);
  expect(cfg.run).toBe('bun dev');
  expect(cfg.gates.map((g) => g.name)).toEqual([
    'tests',
  ]);
});

test('readConfig reads visual, and names a bad one', () => {
  const repo = scratchRepo();
  writeAgents(repo, []);
  const visual = {
    pages: [
      '/',
    ],
    url: 'http://localhost:3000',
  };
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      visual,
    }),
  );
  expect(readConfig(repo).visual).toEqual(visual);
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      visual: {
        pages: [],
        url: 'http://localhost:3000',
      },
    }),
  );
  expect(() => readConfig(repo)).toThrow(`${configFile(repo)}: bad visual`);
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      visual: 'yes',
    }),
  );
  expect(() => readConfig(repo)).toThrow(`${configFile(repo)}: bad visual`);
});
