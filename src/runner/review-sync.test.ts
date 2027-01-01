import { expect, spyOn, test } from 'bun:test';
import type { World } from './world.ts';
import { createWorld, step, toReview } from './world.ts';

function decisions(world: World): unknown[] {
  return world.store
    .events({
      itemId: world.itemId,
    })
    .filter((event) => event.type === 'review.decision')
    .map((event) => event.data);
}

async function poll(world: World, decision: string): Promise<void> {
  world.clock.now = new Date(world.clock.now.getTime() + 61_000);
  world.gh.reply(
    'pr view',
    JSON.stringify({
      reviewDecision: decision,
    }),
  );
  await world.work();
}

test('only a change request brings comments into review', async () => {
  const world = createWorld();
  await toReview(world);
  world.gh.reply('repo view', '{"nameWithOwner":"a/b"}');
  world.gh.reply('api repos-a-b-pulls-1-reviews', '[]');
  world.gh.reply('api repos-a-b-pulls-1-comments', '[]');
  world.gh.reply('api repos-a-b-issues-1-comments', '[[{"id":1,"body":"Hi"}]]');
  await poll(world, '');
  expect(decisions(world)).toMatchObject([
    {
      comments: [],
    },
  ]);
  await poll(world, 'CHANGES_REQUESTED');
  const calls = world.gh.calls().length;
  await world.work();
  expect(world.gh.calls()).toHaveLength(calls);
  await poll(world, 'CHANGES_REQUESTED');
  expect(decisions(world)).toHaveLength(2);
  expect(decisions(world).at(-1)).toMatchObject({
    comments: [
      {
        body: 'Hi',
      },
    ],
    decision: 'CHANGES_REQUESTED',
  });
  await poll(world, 'APPROVED');
  expect(decisions(world).at(-1)).toMatchObject({
    decision: 'APPROVED',
  });
  expect(step(world)).toBe('review');
});

test('unavailable or malformed reviews do not stop the worker', async () => {
  const world = createWorld();
  await toReview(world);
  world.gh.reply('repo view', 'invalid');
  const log = spyOn(console, 'error').mockImplementation(() => undefined);
  using cleanup = new DisposableStack();
  cleanup.defer(() => log.mockRestore());
  await poll(world, '');
  expect(log).toHaveBeenCalledWith(
    'GitHub review lookup failed',
    expect.stringContaining('gh repo view is not valid JSON'),
  );
  world.gh.reply('repo view', 'unavailable', 1);
  await poll(world, '');
  expect(decisions(world)).toEqual([]);
  expect(step(world)).toBe('review');
});
