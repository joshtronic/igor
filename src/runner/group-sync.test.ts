import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { git, mainMoves } from '../testing/index.ts';
import {
  approvedAcross,
  bouncedTo,
  builtAcross,
  grouped,
  writesApi,
} from './group-world.ts';
import { abandonItem } from './index.ts';
import { step, stuck, toReview } from './world.ts';

test("gates bring another repo's branch up to date first", async () => {
  const { api, part, world } = await builtAcross();
  mainMoves(api, 'other.txt', 'other\n');
  await world.work();
  expect(step(world)).toBe('proof');
  expect(git(part, 'log', '-1', '--format=%s')).toBe('chore: merge main');
});

test("another repo's conflicts send the build to resolve them", async () => {
  const { api, part, world } = await builtAcross();
  mainMoves(api, 'api.txt', 'clashing\n');
  await world.work();
  expect(bouncedTo(world)).toEqual({
    reason: `${basename(api)}: conflicts with main in api.txt`,
    step: 'build',
  });
  await world.work();
  expect(world.seen.at(-1)?.context).toContain(`${part}/api.txt`);
});

test('markers left in another repo send the build back', async () => {
  const { api, world } = await builtAcross();
  mainMoves(api, 'api.txt', 'clashing\n');
  await world.work();
  await world.work();
  expect(stuck(world)).toContain(
    `conflict markers left in ${basename(api)}/api.txt`,
  );
});

test("another repo's main moving after approval reruns the gates", async () => {
  const { api, world } = await approvedAcross();
  mainMoves(api, 'other.txt', 'other\n');
  await world.work();
  expect(step(world)).toBe('gates');
});

test("abandoning a group item closes and clears each repo's part", async () => {
  const { api, world } = grouped();
  await toReview(world, writesApi('api.txt', 'endpoint\n'));
  const [part = ''] = world.seen.at(-1)?.dirs ?? [];
  abandonItem(
    {
      ghBin: world.gh.bin,
      stateDir: world.stateDir,
      store: world.store,
    },
    world.itemId,
    'not needed',
  );
  const closed = world.gh.calls().filter((c) => c.args[1] === 'close');
  expect(closed.map((c) => c.cwd)).toEqual([
    world.repo,
    api,
  ]);
  expect(existsSync(part)).toBe(false);
  expect(git(api, 'branch', '--list', 'igor/1-*')).toBe('');
  expect(git(api, 'ls-remote', '--heads', 'origin', 'igor/1-*')).toContain(
    'refs/heads/igor/1-add-a-dark-mode',
  );
});
