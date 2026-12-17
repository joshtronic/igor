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
      + 'remove "gates" from .igor/config.json',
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
