import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { readConfig } from '../project/index.ts';
import { git, scratchRepo, scratchStore } from '../testing/index.ts';
import { offerRegister } from './register.ts';

const scratch = scratchStore();

type Talk = {
  asked: string[];
  said: string[];
};

async function offer(cwd: string, answers: string[]): Promise<Talk> {
  const talk: Talk = {
    asked: [],
    said: [],
  };
  await offerRegister({
    cwd,
    ask: (question) => {
      talk.asked.push(question);
      return Promise.resolve(answers.shift());
    },
    out: (line) => talk.said.push(line),
    store: scratch.store(),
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

test('enter takes the detected forge', async () => {
  const repo = githubRepo();
  const talk = await offer(repo, [
    '',
    '',
  ]);
  expect(readConfig(repo).forge).toBe('github');
  expect(isRegistered(repo)).toBe(true);
  expect(talk.said.at(-1)).toBe(
    `registered ${basename(repo)} (${repo}); `
      + '.igor/config.json is written but not committed',
  );
});

test('answers are numbered and the detected one is marked', async () => {
  const talk = await offer(githubRepo(), [
    '',
    '',
  ]);
  expect(talk.said.slice(0, 4)).toEqual([
    'Forge (from origin: github.com)',
    '  1) GitHub ←',
    '  2) GitLab (not supported yet)',
    '  3) Forgejo (not supported yet)',
  ]);
  expect(talk.asked[1]).toBe('Pick [1]: ');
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
      gates: [],
      workflow: 'change',
    }),
  );
  const talk = await offer(repo, [
    '',
  ]);
  expect(talk.asked).toHaveLength(1);
  expect(isRegistered(repo)).toBe(true);
  expect(readConfig(repo).gates).toEqual([]);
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
    ask: (question) =>
      question.startsWith('Pick')
        ? Promise.reject(new TypeError('terminal gone'))
        : Promise.resolve(answers.shift()),
    cwd: githubRepo(),
    out: () => undefined,
    store: scratch.store(),
  });
  await expect(offered).rejects.toThrow('terminal gone');
});
