import { expect, test } from 'bun:test';
import {
  configFile,
  scratchRepo,
  writeAgents,
  writeConfigFile,
} from '../testing/index.ts';
import { readConfig } from './index.ts';

const pairGood = {
  allowHosts: [],
  checks: [],
  defaultBranch: 'main',
  forge: 'github',
  gates: {
    tests: 'bun test',
  },
  workflow: 'change',
};

const evidence = [
  'bun',
  'evidence',
  '{base}',
  '{head}',
];

const bodyCheck = [
  'bun',
  'pr-body',
  '{file}',
  '{sha}',
];

function configWith(extra: Record<string, unknown>): string {
  const repo = scratchRepo();
  writeAgents(repo);
  writeConfigFile(
    repo,
    JSON.stringify({
      ...pairGood,
      ...extra,
    }),
  );
  return repo;
}

test('the evidence command and body check are read together', () => {
  expect(
    readConfig(
      configWith({
        bodyCheck,
        evidence,
      }),
    ),
  ).toMatchObject({
    bodyCheck,
    evidence,
  });
});

test('the evidence command and body check come as a pair', () => {
  const alone = configWith({
    evidence,
  });
  expect(() => readConfig(alone)).toThrow(
    `[project] ${configFile(alone)}: bad bodyCheck: it comes with evidence`,
  );
  const check = configWith({
    bodyCheck,
  });
  expect(() => readConfig(check)).toThrow(
    `[project] ${configFile(check)}: bad evidence: it comes with bodyCheck`,
  );
});
