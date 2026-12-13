import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { createItem, itemState, setAfter } from '../item/index.ts';
import {
  createWorld,
  happy,
  ready,
  registered,
  specced,
  started,
  step,
  toReview,
  workflow,
} from './world.ts';

test('a new idea waits for you; the worker leaves it alone', async () => {
  const world = createWorld();
  expect(await world.work()).toBeNull();
  expect(step(world)).toBe('brainstorm');
  expect(world.seen).toEqual([]);
});

test('the worker leaves an approved item waiting at ready', async () => {
  const world = createWorld();
  ready(world);
  expect(await world.work()).toBeNull();
  expect(step(world)).toBe('ready');
});

test('after approval, four runs build, gate, prove and open a PR', async () => {
  const world = createWorld();
  await toReview(world);
  expect(step(world)).toBe('review');
  expect(world.seen[0]?.cwd).toBe(join(world.stateDir, 'worktrees', '1'));
  expect(
    itemState(world.store, workflow, world.itemId).artifacts.proof,
  ).toMatchObject({
    added: 1,
    files: 1,
    gatesPassed: true,
    tier: 'low',
  });
});

test('the worker records which step it started before running it', async () => {
  const world = createWorld();
  started(world);
  await world.work();
  const runs = world.store
    .events({
      itemId: world.itemId,
    })
    .filter((e) => e.type === 'run.started')
    .map((e) => e.data);
  expect(runs).toEqual([
    {
      step: 'build',
    },
  ]);
});

test("one project's worker leaves other projects' items alone", async () => {
  const world = createWorld();
  const other = registered(world.store).projectId;
  const otherId = createItem(world.store, other, 'Add a footer');
  started(world);
  started(world, otherId);
  expect((await world.work(happy, other))?.itemId).toBe(otherId);
  expect(step(world)).toBe('build');
});

test('an item after an unfinished one waits for it', async () => {
  const world = createWorld();
  const project = itemState(world.store, workflow, world.itemId).projectId;
  const next = createItem(world.store, project, 'Add a footer');
  setAfter(world.store, workflow, next, world.itemId);
  specced(world);
  started(world, next);
  expect(await world.work()).toBeNull();
});
