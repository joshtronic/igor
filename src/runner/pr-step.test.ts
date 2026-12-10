import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import type { World } from './world.ts';
import { createWorld, step, stuck, toBuild, workflow } from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

async function toPr(world: World): Promise<void> {
  await toBuild(world);
  for (let index = 0; index < 3; index += 1) {
    await world.work();
  }
  expect(step(world)).toBe('pr');
}

function remoteHead(world: World): string {
  return (
    git(world.repo, 'ls-remote', 'origin', `refs/heads/${branch}`).split(
      '\t',
    )[0] ?? ''
  );
}

test('after proof, Igor pushes the branch and opens a PR', async () => {
  const world = createWorld();
  await toPr(world);
  expect(await world.work()).toMatchObject({
    outcome: 'success',
    step: 'pr',
  });
  expect(step(world)).toBe('review');
  expect(remoteHead(world)).toBe(git(world.repo, 'rev-parse', branch));
  const create = world.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args).toEqual([
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    branch,
    '--title',
    'Add a dark mode',
    '--body-file',
    '-',
  ]);
  expect(create?.stdin).toContain('A dark mode');
  expect(itemState(world.store, workflow, world.itemId).artifacts.pr).toEqual({
    number: 1,
    url: 'https://github.com/someone/repo/pull/1',
  });
});

test('a pushback lands as new commits on the same PR', async () => {
  const world = createWorld();
  await toPr(world);
  await world.work();
  const first = remoteHead(world);
  pushBack(world.store, workflow, world.itemId, 'too dark');
  for (let index = 0; index < 4; index += 1) {
    await world.work({
      build: (req) => {
        writeFileSync(join(req.cwd, 'feature.txt'), 'dimmer\n');
        return {
          artifact: {
            commit: 'fix: dim the dark mode',
            pushbacks: [
              {
                id: 1,
                name: 'feature.test.ts',
                reason: 'the shade is tested',
                resolution: 'check',
              },
            ],
            summary: 'Dimmer.',
          },
          log: req.logPath,
          result: 'success',
        };
      },
    });
  }
  expect(step(world)).toBe('review');
  expect(
    git(world.repo, 'merge-base', '--is-ancestor', first, remoteHead(world)),
  ).toBe('');
  expect(remoteHead(world)).not.toBe(first);
  const verbs = world.gh.calls().map((c) => c.args.slice(1, 3).join(' '));
  expect(verbs.filter((v) => v.startsWith('create'))).toHaveLength(1);
  expect(verbs).toContain('edit 1');
});

test('main moving after the gates sends the item back to them', async () => {
  const world = createWorld();
  await toPr(world);
  mainMoves(world.repo, 'other.txt', 'other\n');
  expect(await world.work()).toMatchObject({
    outcome: 'behind',
    reason: 'main moved; bringing the branch up to date',
    step: 'pr',
  });
  expect(step(world)).toBe('gates');
  expect(stuck(world)).toBeNull();
  for (let index = 0; index < 3; index += 1) {
    await world.work();
  }
  expect(step(world)).toBe('review');
  expect(git(world.repo, 'show', `origin/${branch}:other.txt`)).toBe('other');
});

test('a push the remote refuses stops the item at pr, saying why', async () => {
  const world = createWorld();
  await toPr(world);
  const origin = git(world.repo, 'remote', 'get-url', 'origin');
  const hook = join(origin, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "branch is protected" >&2\nexit 1\n');
  Bun.spawnSync([
    'chmod',
    '+x',
    hook,
  ]);
  expect((await world.work())?.outcome).toBe('recorded');
  expect(step(world)).toBe('pr');
  expect(stuck(world)).toContain('branch is protected');
  expect(world.gh.calls()).toEqual([]);
});

test('gh failing stops the item at pr, with its output', async () => {
  const world = createWorld();
  await toPr(world);
  world.gh.fail('HTTP 401: Bad credentials');
  expect((await world.work())?.outcome).toBe('recorded');
  expect(stuck(world)).toContain('HTTP 401: Bad credentials');
});

test('a forge Igor cannot open PRs on yet stops the item at pr', async () => {
  const world = createWorld();
  await toPr(world);
  const file = join(world.repo, '.igor', 'config.json');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('"github"', '"gitlab"'),
  );
  expect((await world.work())?.outcome).toBe('recorded');
  expect(stuck(world)).toContain("GitLab isn't supported yet");
});

test('an approved PR moves on to ship', async () => {
  const world = createWorld();
  await toPr(world);
  await world.work();
  move(world.store, workflow, world.itemId, 'approve');
  expect(step(world)).toBe('ship');
});
