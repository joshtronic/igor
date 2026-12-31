import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeGithubApp } from '../machine/index.ts';
import {
  fakeAppCurl,
  fakePlanner,
  gatesPlan,
  git,
  scratchRepo,
  writeAgents,
} from '../testing/index.ts';
import { runCommand } from './commands.ts';
import type { Asking } from './setup-world.ts';
import { asking } from './setup-world.ts';

type Hub = Asking & {
  base: string;
  repos: string;
};

function hub(answers: string[] = [], gates = 'tests: true'): Hub {
  const world = asking([
    ...answers,
    ...Array(20).fill(''),
  ]);
  mkdirSync(world.configDir, {
    recursive: true,
  });
  world.ctx.env.piBin = fakePlanner(
    world.configDir,
    Array(20).fill(gatesPlan(gates)),
  );
  const base = mkdtempSync(join(tmpdir(), 'igor-hub-'));
  const repos = join(world.configDir, '..', 'repos');
  world.ctx.env.githubUrl = base;
  world.ctx.env.reposDir = repos;
  return {
    ...world,
    base,
    repos,
  };
}

function published(world: Hub, name: string, gates: string[]): void {
  const repo = scratchRepo();
  writeAgents(repo, gates);
  git(repo, 'add', 'AGENTS.md');
  git(repo, 'commit', '-q', '-m', 'gates');
  git(repo, 'clone', '-q', '--bare', repo, join(world.base, 'acme', name));
}

function initOf(world: Hub, target: string): Promise<number> {
  return runCommand(
    [
      'init',
      target,
    ].filter(Boolean),
    world.ctx.env,
    world.ctx.io,
  );
}

test('init clones owner/repo into its folder and registers it', async () => {
  const world = hub();
  published(world, 'api.git', [
    'tests: true',
  ]);
  expect(await initOf(world, 'acme/api')).toBe(0);
  const dest = join(world.repos, 'acme', 'api');
  expect(world.said).toContain(`Cloning acme/api into ${dest}…`);
  expect(world.ctx.store.projects().map((p) => p.path)).toEqual([
    git(dest, 'rev-parse', '--show-toplevel'),
  ]);
  expect(world.asked).toEqual([
    'Save these gates? [Y/n] ',
  ]);
});

test('a clone whose gates fail on main is removed', async () => {
  const world = hub([], 'tests: false');
  published(world, 'api.git', [
    'tests: false',
  ]);
  expect(await initOf(world, 'https://github.com/acme/api')).toBe(1);
  const dest = join(world.repos, 'acme', 'api');
  expect(world.said.at(-1)).toBe(`removed the clone at ${dest}`);
  expect(existsSync(dest)).toBe(false);
});

test('init says why a clone failed, and never clones onto one', async () => {
  const world = hub();
  expect(await initOf(world, 'acme/nope')).toBe(1);
  expect(world.said.at(-1)).toStartWith('igor: could not clone acme/nope: ');
  published(world, 'api.git', [
    'tests: true',
  ]);
  await initOf(world, 'acme/api');
  expect(await initOf(world, 'git@github.com:acme/api.git')).toBe(1);
  expect(world.said.at(-1)).toEndWith(' registers it');
});

test('a repo already registered is refused from another path', async () => {
  const world = hub();
  published(world, 'api.git', [
    'tests: true',
  ]);
  await initOf(world, 'acme/api');
  const other = mkdtempSync(join(tmpdir(), 'igor-other-'));
  git(other, 'clone', '-q', join(world.base, 'acme', 'api.git'), '.');
  expect(await initOf(world, other)).toBe(1);
  expect(world.said.at(-1)).toContain('is this repo; it is registered');
});

function withApp(world: Hub, names: string[]): void {
  const [curl, dir, key] = fakeAppCurl();
  writeFileSync(join(dir, 'installations.json'), '[{"id":7}]');
  writeFileSync(
    join(dir, 'repositories-7.json'),
    JSON.stringify({
      repositories: names.map((full_name) => ({
        full_name,
      })),
    }),
  );
  world.ctx.env.curlBin = curl;
  writeGithubApp(world.configDir, {
    key,
    id: '1',
  });
  for (const name of names) {
    published(world, `${name.split('/')[1]}.git`, [
      'tests: true',
    ]);
  }
}

test('outside a repo, init offers the repos the App can reach', async () => {
  const world = hub([
    '2',
    '',
    '1',
    '',
  ]);
  withApp(world, [
    'acme/api',
    'acme/web',
  ]);
  expect(await initOf(world, '')).toBe(0);
  expect(world.said).toContain('Clone and register which repo?');
  expect(world.ctx.store.projects().map((p) => p.name)).toEqual([
    'web',
  ]);
  world.said.length = 0;
  expect(await initOf(world, '')).toBe(0);
  expect(world.said).toContain('  1) acme/api');
  expect(world.said).not.toContain('  2) acme/web');
  expect(await initOf(world, '')).toBe(1);
  expect(world.said.at(-1)).toBe(
    'igor: every repo the GitHub App is installed on is registered',
  );
});

test('outside a repo with no App, init says how to clone one', async () => {
  const world = hub();
  expect(await initOf(world, '')).toBe(1);
  expect(world.said.at(-1)).toBe(
    `igor: not a git repository: ${world.ctx.env.cwd}; `
      + 'igor init owner/repo clones one',
  );
});
