import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo, writeAgents } from '../testing/index.ts';
import { runCommand } from './commands.ts';
import type { Asking } from './setup-world.ts';
import { asking } from './setup-world.ts';

type Hub = Asking & {
  base: string;
  repos: string;
};

function hub(): Hub {
  const world = asking([]);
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
    ],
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
  expect(world.asked).toEqual([]);
});

test('a clone whose gates fail on main is removed', async () => {
  const world = hub();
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
