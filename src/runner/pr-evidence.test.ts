import { expect, test } from 'bun:test';
import { itemState } from '../item/index.ts';
import {
  checksSay,
  edits,
  opened,
  shaOf,
  toPr,
  withEvidence,
} from './pr-world.ts';
import { createWorld, step, workflow } from './world.ts';

test('with evidence, the body is scorecard then evidence', async () => {
  const world = createWorld();
  withEvidence(world);
  expect(await opened(world)).toContain('| CI | ⏳ running |');
  const sha = shaOf(world);
  const body = edits(world).at(-1) ?? '';
  expect(body).toContain(
    '## Evidence origin/main..origin/igor/1-add-a-dark-mode',
  );
  const checks = 'https://github.com/someone/repo/pull/1/checks';
  expect(body).toContain(`✅ \`check\` pass on \`${sha}\`: ${checks}`);
  expect(body.indexOf('| Gates | tests ✅ |')).toBeLessThan(
    body.indexOf('## Evidence'),
  );
  expect(step(world)).toBe('review');
});

test('while CI runs the PR waits at pr', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'pending');
  await world.work();
  expect(step(world)).toBe('pr');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
  expect(edits(world)).toEqual([]);
});

test('failing CI sends the item back to build', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'fail');
  await world.work();
  expect(step(world)).toBe('build');
});

test('a body the check refuses stops the item', async () => {
  const world = createWorld();
  withEvidence(world, 'echo "no size line" >&2; exit 1');
  await toPr(world);
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'pr run failed: the body check refused it: no size line',
  );
});

test('CI that passes on a later visit reuses the open PR', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'pending');
  await world.work();
  checksSay(world, 'pass');
  world.clock.now = new Date(world.clock.now.getTime() + 120_000);
  await world.work();
  expect(world.gh.calls().filter((c) => c.args[1] === 'create')).toHaveLength(
    1,
  );
  expect(step(world)).toBe('review');
});

test('checks Igor cannot read stop the item at pr', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  world.gh.reply('pr checks', 'HTTP 502: bad gateway', 1);
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'pr run failed: HTTP 502: bad gateway',
  );
});

test('the scorecard fills its CI row once CI passes', async () => {
  const world = createWorld();
  expect(await opened(world)).toContain('| CI | ⏳ running |');
  expect(edits(world).at(-1)).toContain(
    `| CI | ✅ 1 check passes on \`${shaOf(world)}\` |`,
  );
  expect(step(world)).toBe('review');
});

test('without evidence the PR still waits on CI', async () => {
  const world = createWorld();
  await toPr(world);
  checksSay(world, 'pending');
  await world.work();
  expect(step(world)).toBe('pr');
  expect(edits(world)).toEqual([]);
});
