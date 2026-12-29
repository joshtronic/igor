import { expect, test } from 'bun:test';
import { move } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { World } from './world.ts';
import { builds, createWorld, toBuild, toReview, workflow } from './world.ts';

function lastOf(world: World, type: string): Record<string, unknown> {
  const event = world.store
    .events({
      itemId: world.itemId,
    })
    .findLast((e) => e.type === type);
  return isRecord(event?.data) ? event.data : {};
}

test('a build run records how long it took, its tokens and cost', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    build: (req) => ({
      ...builds(req),
      usage: {
        cost: 0.042,
        inputTokens: 1_200,
        outputTokens: 300,
        toolErrors: 1,
        turns: 7,
      },
    }),
  });
  expect(lastOf(world, 'run.recorded').spent).toEqual({
    cost: 0.042,
    seconds: expect.any(Number),
    tokens: 1_500,
    toolErrors: 1,
    turns: 7,
  });
});

test('an approval records how long it waited on the operator', async () => {
  const world = createWorld();
  await toReview(world);
  move(world.store, workflow, world.itemId, 'approve');
  expect(lastOf(world, 'item.moved').waited).toEqual(expect.any(Number));
});
