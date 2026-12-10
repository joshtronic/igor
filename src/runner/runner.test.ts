import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createItem, itemState, setAfter } from '../item/index.ts';
import {
  happy,
  registered,
  spec,
  step,
  toReview,
  workflow as w,
  createWorld as world,
} from './world.ts';

test('the shape run works in a scratch worktree; then approve', async () => {
  const x = world();
  expect(await x.work()).toEqual({
    itemId: x.itemId,
    outcome: 'success',
    step: 'shape',
  });
  expect(step(x)).toBe('approve');
  expect(x.seen[0]?.cwd).toBe(join(x.stateDir, 'scratch', '1', '1'));
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(spec);
  expect(existsSync(join(x.stateDir, 'worktrees', '1'))).toBe(false);
});

test('after approval, four runs build, gate, prove and open a PR', async () => {
  const x = world();
  await toReview(x);
  expect(step(x)).toBe('review');
  expect(x.seen[1]?.cwd).toBe(join(x.stateDir, 'worktrees', '1'));
  expect(itemState(x.store, w, x.itemId).artifacts.proof).toMatchObject({
    added: 1,
    files: 1,
    gatesPassed: true,
    tier: 'low',
  });
});

test('the worker records which step it started before running it', async () => {
  const x = world();
  await x.work();
  const started = x.store
    .events({
      itemId: x.itemId,
    })
    .filter((e) => e.type === 'run.started')
    .map((e) => e.data);
  expect(started).toEqual([
    {
      step: 'shape',
    },
  ]);
});

test("one project's worker leaves other projects' items alone", async () => {
  const x = world();
  const other = registered(x.store).projectId;
  const otherId = createItem(x.store, other, 'Add a footer');
  expect((await x.work(happy, other))?.itemId).toBe(otherId);
  expect(step(x)).toBe('shape');
});

test('an item after an unfinished one waits for it', async () => {
  const x = world();
  const project = itemState(x.store, w, x.itemId).projectId;
  const next = createItem(x.store, project, 'Add a footer');
  setAfter(x.store, w, next, x.itemId);
  expect((await x.work())?.itemId).toBe(x.itemId);
  expect(await x.work()).toBeNull();
});
