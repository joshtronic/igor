import { expect, test } from 'bun:test';
import { isRecord } from '../json/index.ts';
import { pushBack } from '../pushback/index.ts';
import { writeAgents } from '../testing/index.ts';
import type { World } from './world.ts';
import { createWorld, toBuild, toReview, workflow } from './world.ts';

function backs(world: World): unknown[] {
  return world.store
    .events({
      itemId: world.itemId,
    })
    .filter((e) => e.type === 'item.moved')
    .map((e) => (isRecord(e.data) ? e.data.back : undefined))
    .filter((back) => back !== undefined);
}

test('each send-back says who sent it, why, and which round', async () => {
  const world = createWorld();
  writeAgents(world.repo, [
    'tests: false',
  ]);
  await toBuild(world);
  for (let i = 0; i < 4; i += 1) {
    await world.work();
  }
  expect(backs(world)).toEqual([
    {
      by: 'gate',
      round: 1,
      why: 'tests (exit 1)',
    },
    {
      by: 'gate',
      round: 2,
      why: 'tests (exit 1)',
    },
  ]);
});

test("an operator's pushback is a send-back with its note", async () => {
  const world = createWorld();
  await toReview(world);
  pushBack(world.store, workflow, world.itemId, 'name it better');
  expect(backs(world)).toEqual([
    {
      by: 'operator',
      round: 1,
      why: 'name it better',
    },
  ]);
});
