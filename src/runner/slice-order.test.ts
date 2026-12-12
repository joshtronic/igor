import { expect, test } from 'bun:test';
import { createChild, featureBranchOf, itemState } from '../item/index.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { createWorld, specced, workflow } from './world.ts';

function slice(world: World, sliceNumber: number, step: string): number {
  const parent = itemState(world.store, workflow, world.itemId);
  return createChild(world.store, workflow, {
    step,
    base:
      sliceNumber === 1
        ? featureBranchOf(parent)
        : `igor/1-add-a-dark-mode-${sliceNumber - 1}`,
    branch: `igor/1-add-a-dark-mode-${sliceNumber}`,
    merges: [],
    parent: world.itemId,
    slice: sliceNumber,
    summary: `Slice ${sliceNumber}.`,
    title: `feat: slice ${sliceNumber}`,
  });
}

async function waited(world: World, id: number, step: string): Promise<string> {
  specced(world);
  const done = await world.work();
  expect(done).toMatchObject({
    step,
    itemId: id,
    outcome: 'recorded',
  });
  expect(itemState(world.store, workflow, id).stuck).toBeNull();
  return String(runsOf(world.store, id, step).at(-1)?.reason);
}

test('a slice waits at pr until the build has finished cutting', async () => {
  const world = createWorld();
  const one = slice(world, 1, 'pr');
  expect(await waited(world, one, 'pr')).toBe(
    'waiting on the build to finish cutting',
  );
});

test("slice 2 waits at pr until slice 1's PR is open", async () => {
  const world = createWorld();
  slice(world, 1, 'review');
  const two = slice(world, 2, 'pr');
  expect(await waited(world, two, 'pr')).toBe("waiting on slice 1's PR");
});

test('slice 2 waits at ship until slice 1 is merged', async () => {
  const world = createWorld();
  slice(world, 1, 'review');
  const two = slice(world, 2, 'ship');
  expect(await waited(world, two, 'ship')).toBe('waiting on slice 1 to merge');
});
