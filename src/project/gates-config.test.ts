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
  gates: {
    tests: 'make test',
  },
  workflow: 'change',
};

test("the config's gates win over AGENTS.md's", () => {
  const repo = scratchRepo();
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      gates: {
        tests: 'make test',
      },
    }),
  );
  writeAgents(repo, [
    'tests: bun test',
  ]);
  expect(readConfig(repo).gates.map((g) => g.cmd.at(-1))).toEqual([
    'make test',
  ]);
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      gates: [],
    }),
  );
  expect(() => readConfig(repo)).toThrow(
    `${configFile(repo)}: gates must map each role to its command`,
  );
});

test('readConfig reads checks, and names a bad one', () => {
  const repo = scratchRepo();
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
  writeConfigFile(
    repo,
    JSON.stringify({
      ...goodConfig,
      gates: {
        run: 'bun dev',
        tests: 'bun test',
      },
    }),
  );
  const cfg = readConfig(repo);
  expect(cfg.run).toBe('bun dev');
  expect(cfg.gates.map((g) => g.name)).toEqual([
    'tests',
  ]);
});

test('readConfig reads visual, and names a bad one', () => {
  const repo = scratchRepo();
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
