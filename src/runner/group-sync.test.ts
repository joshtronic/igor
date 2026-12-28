import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { git, mainMoves } from '../testing/index.ts';
import { approvedAcross, bouncedTo, builtAcross } from './group-world.ts';
import { step, stuck } from './world.ts';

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
