import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { initProject } from '../project/index.ts';
import {
  fakePlanner,
  gatesPlan,
  scratchRepo,
  withOrigin,
  writeAgents,
} from '../testing/index.ts';
import { runCommand } from './commands.ts';
import { init } from './init.ts';
import type { Asking } from './setup-world.ts';
import { asking } from './setup-world.ts';
import { createCli } from './world.ts';

function repoWith(gates: string[]): string {
  const repo = withOrigin(scratchRepo());
  writeAgents(repo, gates);
  return repo;
}

function initIn(world: Asking, repo: string): Promise<number> {
  return runCommand(
    [
      'init',
      repo,
    ],
    world.ctx.env,
    world.ctx.io,
  );
}

function withLead(answers: string[]): [
  Asking,
  string,
] {
  const world = asking(answers);
  mkdirSync(world.configDir, {
    recursive: true,
  });
  world.ctx.env.piBin = fakePlanner(
    world.configDir,
    Array(10).fill(gatesPlan('tests: true')),
  );
  const lead = repoWith([
    'tests: true',
  ]);
  initProject(
    world.ctx.store,
    lead,
    {
      tests: 'true',
    },
    'github',
    {
      configDir: world.configDir,
    },
  );
  return [
    world,
    lead,
  ];
}

test('init registers a repo, then offers to group it', async () => {
  const [world, lead] = withLead([
    '',
    '1',
    '',
    '2',
  ]);
  const api = repoWith([
    'tests: true',
  ]);
  expect(await initIn(world, api)).toBe(0);
  expect(world.said).toContain(
    `${basename(api)} is grouped with ${basename(lead)}`,
  );
});

test('init offers only the leads of groups', async () => {
  const [world, lead] = withLead([
    '',
    '1',
    '',
    '2',
    '',
    '1',
    '',
    '1',
  ]);
  const api = repoWith([
    'tests: true',
  ]);
  await initIn(world, api);
  await initIn(
    world,
    repoWith([
      'tests: true',
    ]),
  );
  expect(world.said).toContain(`  2) ${basename(lead)}`);
  expect(world.said).not.toContain(`  3) ${basename(api)}`);
  expect(world.ctx.store.projects().map((p) => p.leadId)).toEqual([
    undefined,
    1,
    undefined,
  ]);
});

test('init verifies proposed gates against main', async () => {
  const world = asking([
    '1',
    'n',
  ]);
  mkdirSync(world.configDir, {
    recursive: true,
  });
  world.ctx.env.piBin = fakePlanner(world.configDir, [
    gatesPlan('tests: echo red; exit 1'),
  ]);
  const repo = repoWith([
    'tests: echo red; exit 1',
  ]);
  expect(
    await init({
      ...world.ctx,
      args: [
        repo,
      ],
    }),
  ).toBe(1);
  expect(world.said).toContain('red');
  expect(world.said.at(-1)).toBe('nothing was registered');
  expect(world.ctx.store.projects()).toEqual([]);
});

test('guided init takes one path, in a git repo, in a terminal', async () => {
  const world = asking([]);
  const { cwd } = world.ctx.env;
  expect(
    await init({
      ...world.ctx,
      args: [
        cwd,
        cwd,
      ],
    }),
  ).toBe(2);
  await expect(
    init({
      ...world.ctx,
      args: [
        cwd,
      ],
    }),
  ).rejects.toThrow('not a git repository');
  const { ask: _, ...io } = world.ctx.io;
  await expect(
    init({
      ...world.ctx,
      io,
      args: [
        cwd,
      ],
    }),
  ).rejects.toThrow('asks questions in a terminal');
});

test('init takes only a path, and needs a terminal', async () => {
  const cli = createCli();
  expect((await cli.run('init', cli.repo, '--gate', 'tests=true')).code).toBe(
    2,
  );
  expect((await cli.run('init', '--into', 'web')).code).toBe(2);
  expect((await cli.run('init')).err).toContain('asks questions in a terminal');
});
