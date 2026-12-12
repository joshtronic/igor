import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createItem, itemState, setAfter } from '../item/index.ts';
import {
  createWorld,
  happy,
  ready,
  registered,
  spec,
  specced,
  step,
  toReview,
  workflow,
} from './world.ts';

test('a brainstorm run uses a scratch worktree, then approve', async () => {
  const world = createWorld();
  expect(await world.work()).toEqual({
    itemId: world.itemId,
    outcome: 'success',
    step: 'brainstorm',
  });
  expect(step(world)).toBe('approve');
  expect(world.seen[0]?.cwd).toBe(join(world.stateDir, 'scratch', '1', '1'));
  expect(itemState(world.store, workflow, world.itemId).artifacts.spec).toEqual(
    spec,
  );
  expect(existsSync(join(world.stateDir, 'worktrees', '1'))).toBe(false);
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
  ready(world);
  await world.work();
  const started = world.store
    .events({
      itemId: world.itemId,
    })
    .filter((e) => e.type === 'run.started')
    .map((e) => e.data);
  expect(started).toEqual([
    {
      step: 'build',
    },
  ]);
});

test("one project's worker leaves other projects' items alone", async () => {
  const world = createWorld();
  const other = registered(world.store).projectId;
  const otherId = createItem(world.store, other, 'Add a footer');
  ready(world);
  ready(world, otherId);
  expect((await world.work(happy, other))?.itemId).toBe(otherId);
  expect(step(world)).toBe('build');
});

test('an item after an unfinished one waits for it', async () => {
  const world = createWorld();
  const project = itemState(world.store, workflow, world.itemId).projectId;
  const next = createItem(world.store, project, 'Add a footer');
  setAfter(world.store, workflow, next, world.itemId);
  specced(world);
  ready(world, next);
  expect(await world.work()).toBeNull();
});
