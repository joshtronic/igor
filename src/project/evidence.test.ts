import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratchRepo } from '../testing/index.ts';
import { readConfig } from './index.ts';

const pairGood = {
  allowHosts: [],
  checks: [],
  defaultBranch: 'main',
  forge: 'github',
  gates: [
    {
      cmd: [
        'true',
      ],
      name: 'tests',
    },
  ],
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

function configFile(repo: string): string {
  return join(repo, '.igor', 'config.json');
}

function configWith(extra: Record<string, unknown>): string {
  const repo = scratchRepo();
  mkdirSync(join(repo, '.igor'));
  writeFileSync(
    configFile(repo),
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
