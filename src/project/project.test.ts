import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  configFile,
  git,
  hook,
  scratchRepo,
  scratchStore,
  setMerge,
  withOrigin,
  writeAgents,
  writeConfigFile,
} from '../testing/index.ts';
import { initProject, readConfig } from './index.ts';

const scratch = scratchStore();

const gates = {
  tests: 'bun test',
};

const commands = [
  {
    cmd: [
      'sh',
      '-c',
      'bun test',
    ],
    name: 'tests',
  },
];

function hosted(url = 'git@github.com:someone/repo.git'): string {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', url);
  return repo;
}

test('init writes the config and registers the repo by folder name', () => {
  const repo = hosted();
  const project = initProject(scratch.store(), repo, gates);
  expect(project).toMatchObject({
    name: basename(repo),
    path: repo,
  });
  expect(readConfig(repo)).toEqual({
    allowHosts: [],
    checks: [],
    defaultBranch: 'main',
    forge: 'github',
    gates: commands,
    merge: 'chore: merge {base}',
    rulesFile: join(dirname(configFile(repo)), 'AGENTS.md'),
    waitingCap: 10,
    workflow: 'change',
  });
  const config = readFileSync(configFile(repo), 'utf8');
  expect(config).not.toContain('merge');
  expect(config).toContain('"tests": "bun test"');
  expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false);
});

test('the default branch is the one origin points at', () => {
  const repo = withOrigin(scratchRepo('trunk'));
  git(repo, 'checkout', '-q', '-b', 'task/other');
  initProject(scratch.store(), repo, gates, 'github');
  expect(readConfig(repo).defaultBranch).toBe('trunk');
});

test('init refuses a repo with no origin', () => {
  const repo = scratchRepo();
  expect(() => initProject(scratch.store(), repo, gates)).toThrow(
    '[project] no origin remote; Igor works on repos that have one',
  );
});

test('init refuses a host it cannot place, and says how to name one', () => {
  const repo = hosted('git@git.example.com:someone/repo.git');
  expect(() => initProject(scratch.store(), repo, gates)).toThrow(
    "[project] can't tell which forge git.example.com is; "
      + 'run igor init in it to pick one',
  );
});

test('a named forge wins over the host', () => {
  const repo = hosted('git@git.example.com:someone/repo.git');
  initProject(scratch.store(), repo, gates, 'github');
  expect(readConfig(repo).forge).toBe('github');
});

test('GitLab and Forgejo are refused until Igor supports them', () => {
  expect(() =>
    initProject(scratch.store(), hosted('https://gitlab.com/a/b'), gates),
  ).toThrow("[project] GitLab isn't supported yet");
  expect(() =>
    initProject(scratch.store(), hosted('https://codeberg.org/a/b'), gates),
  ).toThrow("[project] Forgejo isn't supported yet");
});

test('init again returns the same project and keeps the config', () => {
  const repo = hosted();
  const first = initProject(scratch.store(), repo, gates);
  const again = initProject(scratch.store(), repo, {});
  expect(again).toEqual(first);
  expect(readConfig(repo).gates).toEqual(commands);
  expect(scratch.store().projects()).toHaveLength(2);
});

test('init again with gates refuses and keeps the config', () => {
  const repo = hosted();
  initProject(scratch.store(), repo, gates);
  const other = {
    lint: 'make lint',
  };
  expect(() => initProject(scratch.store(), repo, other)).toThrow(
    'config.json already has gates; change them there',
  );
  expect(readConfig(repo).gates).toEqual(commands);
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
  const repo = hosted();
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
  writeConfigFile(repo, '{ nope');
  expect(() => readConfig(repo)).toThrow(configFile(repo));
});

const badFields: Record<string, unknown> = {
  allowHosts: [
    1,
  ],
  bodyCheck: [],
  checks: 'lint',
  defaultBranch: '',
  evidence: 'bun evidence',
  forge: 'yolo',
  merge: '',
  workflow: 'other',
};

test('init with no gates is refused', () => {
  expect(() => initProject(scratch.store(), hosted(), {})).toThrow(
    'no tests gate',
  );
});

test('each bad field is named, with the file', () => {
  const repo = scratchRepo();
  writeAgents(repo, []);
  const good = {
    allowHosts: [],
    checks: [],
    defaultBranch: 'main',
    forge: 'github',
    gates: {
      tests: 'bun test',
    },
    workflow: 'change',
  };
  for (const [field, value] of Object.entries(badFields)) {
    writeConfigFile(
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

const refusesChores =
  'grep -q "^chore: " "$1" && { echo "no chores here" >&2; exit 1; }; exit 0';

test("init fails when the commit-msg hook refuses Igor's merge", () => {
  const repo = hosted();
  hook(repo, 'commit-msg', refusesChores);
  expect(() => initProject(scratch.store(), repo, gates)).toThrow(
    'the commit-msg hook refuses the merge message "chore: merge main":\n'
      + 'no chores here\n'
      + `set "merge" in ${configFile(repo)} to a message it accepts; `
      + '{base} stands for the default branch',
  );
});

test('init accepts a merge message the config names', () => {
  const repo = hosted();
  hook(repo, 'commit-msg', refusesChores);
  expect(() => initProject(scratch.store(), repo, gates)).toThrow();
  setMerge(repo, 'Merge {base}');
  expect(initProject(scratch.store(), repo, {}).path).toBe(repo);
  expect(readConfig(repo).merge).toBe('Merge {base}');
});
