import { expect, test } from 'bun:test';
import { createChild, featureBranchOf, itemState } from '../item/index.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { workflow as w, createWorld as world } from './world.ts';

function slice(x: World, n: number, step: string): number {
  const parent = itemState(x.store, w, x.itemId);
  return createChild(x.store, w, {
    step,
    base: n === 1 ? featureBranchOf(parent) : `igor/1-add-a-dark-mode-${n - 1}`,
    branch: `igor/1-add-a-dark-mode-${n}`,
    merges: [],
    parent: x.itemId,
    slice: n,
    summary: `Slice ${n}.`,
    title: `feat: slice ${n}`,
  });
}

async function waited(x: World, id: number, step: string): Promise<string> {
  await x.work();
  const done = await x.work();
  expect(done).toMatchObject({
    step,
    itemId: id,
    outcome: 'recorded',
  });
  expect(itemState(x.store, w, id).stuck).toBeNull();
  return String(runsOf(x.store, id, step).at(-1)?.reason);
}

test("slice 2 waits at pr until slice 1's PR is open", async () => {
  const x = world();
  slice(x, 1, 'review');
  const two = slice(x, 2, 'pr');
  expect(await waited(x, two, 'pr')).toBe("waiting on slice 1's PR");
});

test('slice 2 waits at ship until slice 1 is merged', async () => {
  const x = world();
  slice(x, 1, 'review');
  const two = slice(x, 2, 'ship');
  expect(await waited(x, two, 'ship')).toBe('waiting on slice 1 to merge');
});
