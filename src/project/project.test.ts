import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { git, scratchRepo, scratchStore } from '../testing/index.ts';
import { initProject, readConfig } from './index.ts';

const scratch = scratchStore();

const gates = [
  {
    cmd: [
      'bun',
      'test',
    ],
    name: 'tests',
  },
];

function configFile(repo: string): string {
  return join(repo, '.igor', 'config.json');
}

function writeConfig(repo: string, text: string): void {
  mkdirSync(join(repo, '.igor'), {
    recursive: true,
  });
  writeFileSync(configFile(repo), text);
}

test('init writes the config and registers the repo by folder name', () => {
  const repo = scratchRepo();
  const project = initProject(scratch.store(), repo, gates);
  expect(project).toMatchObject({
    name: basename(repo),
    path: repo,
  });
  expect(readConfig(repo)).toEqual({
    gates,
    allowHosts: [],
    checks: [],
    defaultBranch: 'main',
    ship: 'merge',
    workflow: 'change',
  });
});

test('the default branch is the one origin points at', () => {
  const repo = scratchRepo('trunk');
  git(repo, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  git(
    repo,
    'symbolic-ref',
    'refs/remotes/origin/HEAD',
    'refs/remotes/origin/trunk',
  );
  git(repo, 'checkout', '-q', '-b', 'task/other');
  initProject(scratch.store(), repo, gates);
  expect(readConfig(repo).defaultBranch).toBe('trunk');
});

test('without origin, the default branch is the one checked out', () => {
  const repo = scratchRepo('trunk');
  initProject(scratch.store(), repo, gates);
  expect(readConfig(repo).defaultBranch).toBe('trunk');
});

test('init again returns the same project and keeps the config', () => {
  const repo = scratchRepo();
  const first = initProject(scratch.store(), repo, gates);
  const again = initProject(scratch.store(), repo, []);
  expect(again).toEqual(first);
  expect(readConfig(repo).gates).toEqual(gates);
  expect(scratch.store().projects()).toHaveLength(2);
});

test('init again with gates refuses and keeps the config', () => {
  const repo = scratchRepo();
  initProject(scratch.store(), repo, gates);
  const other = [
    {
      cmd: [
        'make',
      ],
      name: 'build',
    },
  ];
  expect(() => initProject(scratch.store(), repo, other)).toThrow(
    '.igor/config.json already exists; change its gates there',
  );
  expect(readConfig(repo).gates).toEqual(gates);
});

test('init refuses a folder that is not a git repo', () => {
  const plain = mkdtempSync(join(tmpdir(), 'igor-plain-'));
  expect(() => initProject(scratch.store(), plain, gates)).toThrow(
    `[project] not a git repository: ${plain}`,
  );
  rmSync(plain, {
    recursive: true,
  });
});

test('init from inside a repo registers the repo root', () => {
  const repo = scratchRepo();
  mkdirSync(join(repo, 'src'));
  expect(initProject(scratch.store(), join(repo, 'src'), gates).path).toBe(
    repo,
  );
});

test('a missing config names the file', () => {
  const repo = scratchRepo();
  expect(() => readConfig(repo)).toThrow(
    `[project] ${configFile(repo)}: not found; run igor init`,
  );
});

test('a config that is not JSON names the file', () => {
  const repo = scratchRepo();
  writeConfig(repo, '{ nope');
  expect(() => readConfig(repo)).toThrow(configFile(repo));
});

const badFields: Record<string, unknown> = {
  allowHosts: [
    1,
  ],
  checks: 'lint',
  defaultBranch: '',
  gates: [
    {
      cmd: [],
      name: 'empty',
    },
  ],
  ship: 'yolo',
  workflow: 'other',
};

test('each bad field is named, with the file', () => {
  const repo = scratchRepo();
  const good = {
    gates,
    allowHosts: [],
    checks: [],
    defaultBranch: 'main',
    ship: 'merge',
    workflow: 'change',
  };
  for (const [field, value] of Object.entries(badFields)) {
    writeConfig(
      repo,
      JSON.stringify({
        ...good,
        [field]: value,
      }),
    );
    expect(() => readConfig(repo)).toThrow(
      `[project] ${configFile(repo)}: bad ${field}`,
    );
  }
});
