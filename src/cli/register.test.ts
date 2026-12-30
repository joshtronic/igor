import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { writeRules } from '../machine/index.ts';
import { readConfig } from '../project/index.ts';
import {
  fakePlanner,
  gatesPlan,
  git,
  scratchRepo,
  scratchStore,
  writeAgents,
} from '../testing/index.ts';
import type { RegisterDeps } from './register.ts';
import { offerRegister } from './register.ts';

const scratch = scratchStore();

type Talk = {
  asked: string[];
  said: string[];
};

function depsFor(cwd: string, plans: string[]): Omit<RegisterDeps, 'ask'> {
  const dir = mkdtempSync(join(tmpdir(), 'igor-register-'));
  return {
    cwd,
    configDir: join(dir, 'config'),
    out: () => undefined,
    piBin: fakePlanner(dir, plans),
    stateDir: join(dir, 'state'),
    store: scratch.store(),
  };
}

async function offer(
  cwd: string,
  answers: string[],
  deps = depsFor(cwd, [
    gatesPlan('lint: true', 'tests: true'),
  ]),
): Promise<Talk> {
  const talk: Talk = {
    asked: [],
    said: [],
  };
  await offerRegister({
    ...deps,
    ask: (question) => {
      talk.asked.push(question);
      return Promise.resolve(answers.shift());
    },
    out: (line) => talk.said.push(line),
  });
  return talk;
}

function githubRepo(): string {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', 'git@github.com:someone/repo.git');
  return repo;
}

function isRegistered(repo: string): boolean {
  return scratch
    .store()
    .projects()
    .some((p) => p.path === repo);
}

test('outside a git repo nothing is asked', async () => {
  const talk = await offer(mkdtempSync(join(tmpdir(), 'igor-bare-')), []);
  expect(talk.asked).toEqual([]);
});

test('a registered repo is not offered again', async () => {
  const repo = githubRepo();
  scratch.store().addProject({
    name: 'repo',
    path: repo,
  });
  expect((await offer(repo, [])).asked).toEqual([]);
});

test('no leaves the repo unregistered', async () => {
  const repo = githubRepo();
  const talk = await offer(repo, [
    'n',
  ]);
  expect(talk.asked).toEqual([
    `${basename(repo)} isn't registered with Igor. Register it? [Y/n] `,
  ]);
  expect(isRegistered(repo)).toBe(false);
});

test('enter takes the forge, then the gates the session found', async () => {
  const repo = githubRepo();
  const deps = depsFor(repo, [
    gatesPlan('lint: true', 'tests: true'),
  ]);
  writeRules(deps.configDir, 'repo');
  const talk = await offer(
    repo,
    [
      '',
      '',
      'y',
    ],
    deps,
  );
  expect(talk.asked).toEqual([
    `${basename(repo)} isn't registered with Igor. Register it? [Y/n] `,
    'Pick [1]: ',
    'Save these gates? [Y/n] ',
  ]);
  expect(talk.said.slice(0, 4)).toEqual([
    'Forge (from origin: github.com)',
    '  1) GitHub ←',
    '  2) GitLab (not supported yet)',
    '  3) Forgejo (not supported yet)',
  ]);
  expect(readConfig(repo).gates.map((gate) => gate.name)).toEqual([
    'lint',
    'tests',
  ]);
  expect(talk.said.at(-1)).toBe(
    `registered ${basename(repo)} (${repo}); `
      + '.igor/config.json is written but not committed',
  );
});

test('turning the gates down registers nothing', async () => {
  const repo = githubRepo();
  const talk = await offer(repo, [
    '',
    '',
    'n',
  ]);
  expect(talk.said.at(-1)).toBe('nothing was registered');
  expect(isRegistered(repo)).toBe(false);
});

test('a repo whose AGENTS.md has gates skips the session', async () => {
  const repo = githubRepo();
  writeAgents(repo, [
    'lint: true',
    'tests: true',
  ]);
  const talk = await offer(
    repo,
    [
      '',
      '',
    ],
    depsFor(repo, []),
  );
  expect(talk.asked).toHaveLength(2);
  expect(isRegistered(repo)).toBe(true);
});

test('a machine keeps the rules out of the repo by default', async () => {
  const repo = githubRepo();
  const deps = depsFor(repo, [
    gatesPlan('lint: true', 'tests: true'),
  ]);
  const talk = await offer(
    repo,
    [
      '',
      '',
      'y',
    ],
    deps,
  );
  const home = join(deps.configDir, 'projects', basename(repo));
  expect(talk.said.at(-1)).toBe(
    `registered ${basename(repo)} (${repo}); `
      + `its rules are kept on this machine in ${home}`,
  );
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('an unsupported forge is refused', async () => {
  const repo = githubRepo();
  const talk = await offer(repo, [
    '',
    '2',
  ]);
  expect(talk.said.at(-1)).toBe("[project] GitLab isn't supported yet");
  expect(isRegistered(repo)).toBe(false);
});

test('an existing config is used as is', async () => {
  const repo = githubRepo();
  mkdirSync(join(repo, '.igor'));
  writeFileSync(
    join(repo, '.igor', 'config.json'),
    JSON.stringify({
      allowHosts: [],
      checks: [],
      defaultBranch: 'main',
      forge: 'github',
      gates: {
        tests: 'true',
      },
      workflow: 'change',
    }),
  );
  writeAgents(repo);
  const talk = await offer(repo, [
    '',
  ]);
  expect(talk.asked).toHaveLength(1);
  expect(talk.said).toEqual([
    `registered ${basename(repo)} (${repo})`,
  ]);
  expect(readConfig(repo).gates).toHaveLength(1);
});

test('a bad pick asks again, and running out of answers cancels', async () => {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', 'https://git.example.org/me/repo');
  const talk = await offer(repo, [
    '',
    '',
    '9',
  ]);
  expect(talk.asked).toEqual([
    `${basename(repo)} isn't registered with Igor. Register it? [Y/n] `,
    'Pick: ',
    'Pick: ',
    'Pick: ',
  ]);
  expect(isRegistered(repo)).toBe(false);
});

test('an error that is not Igor’s still escapes', async () => {
  const answers = [
    '',
  ];
  const offered = offerRegister({
    ...depsFor(githubRepo(), []),
    ask: (question) =>
      question.startsWith('Pick')
        ? Promise.reject(new TypeError('terminal gone'))
        : Promise.resolve(answers.shift()),
  });
  await expect(offered).rejects.toThrow('terminal gone');
});

test('gates with no tests register only on a yes', async () => {
  for (const last of [
    '',
    'y',
  ]) {
    const repo = githubRepo();
    const plan = depsFor(repo, [
      gatesPlan('lint: true'),
    ]);
    const talk = await offer(
      repo,
      [
        '',
        '',
        'y',
        last,
      ],
      plan,
    );
    expect(talk.asked.at(-1)).toBe(
      'These gates run no tests, so nothing shows a change works. '
        + 'Register without a tests gate? [y/N] ',
    );
    expect(isRegistered(repo)).toBe(last === 'y');
  }
});
