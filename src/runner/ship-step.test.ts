import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import type { World } from './world.ts';
import {
  createWorld,
  leftovers,
  step,
  stuck,
  toReview,
  workflow,
} from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

const mergeSha = 'f00dfeed00000000000000000000000000000000';

async function approved(): Promise<World> {
  const world = createWorld();
  await toReview(world);
  move(world.store, workflow, world.itemId, 'approve');
  return world;
}

function merges(world: World): string[][] {
  return world.gh
    .calls()
    .filter((c) => c.args[1] === 'merge')
    .map((c) => c.args);
}

function bounced(world: World): string | undefined {
  return itemState(world.store, workflow, world.itemId).bounced?.reason;
}

test('an approved item merges its PR and is done', async () => {
  const world = await approved();
  const head = git(world.repo, 'rev-parse', branch);
  expect(await world.work()).toMatchObject({
    outcome: 'success',
    step: 'ship',
  });
  expect(step(world)).toBe('done');
  expect(merges(world)).toEqual([
    [
      'pr',
      'merge',
      '1',
      '--merge',
      '--match-head-commit',
      head,
    ],
  ]);
  expect(itemState(world.store, workflow, world.itemId).artifacts.ship).toEqual(
    {
      number: 1,
      sha: mergeSha,
      url: 'https://github.com/someone/repo/pull/1',
    },
  );
});

test('Igor merges the way the repo allows', async () => {
  const world = await approved();
  world.gh.reply(
    'repo view',
    JSON.stringify({
      mergeCommitAllowed: false,
      rebaseMergeAllowed: true,
      squashMergeAllowed: true,
    }),
  );
  await world.work();
  expect(merges(world)[0]?.[3]).toBe('--squash');
});

test('Igor rebases when the repo allows nothing else', async () => {
  const world = await approved();
  world.gh.reply(
    'repo view',
    JSON.stringify({
      mergeCommitAllowed: false,
      rebaseMergeAllowed: true,
      squashMergeAllowed: false,
    }),
  );
  await world.work();
  expect(merges(world)[0]?.[3]).toBe('--rebase');
});

test('a merged item leaves no worktree or local branch behind', async () => {
  const world = await approved();
  await world.work();
  expect(leftovers(world)).toEqual([]);
  expect(git(world.repo, 'worktree', 'list')).not.toContain(world.stateDir);
  expect(git(world.repo, 'ls-remote', 'origin', branch)).toContain(branch);
});

test('ship waits while the checks are still running', async () => {
  const world = await approved();
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pending',
        name: 'check',
      },
    ]),
    8,
  );
  expect((await world.work())?.outcome).toBe('recorded');
  expect(step(world)).toBe('ship');
  expect(stuck(world)).toBeNull();
  expect(merges(world)).toEqual([]);
  expect(await world.work()).toBeNull();
  world.clock.now = new Date(world.clock.now.getTime() + 60 * 1_000);
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pass',
        name: 'check',
      },
    ]),
  );
  await world.work();
  expect(step(world)).toBe('done');
});

test('a failed check sends the item back to review, naming it', async () => {
  const world = await approved();
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'fail',
        name: 'check',
      },
      {
        bucket: 'pass',
        name: 'lint',
      },
    ]),
    1,
  );
  await world.work();
  expect(step(world)).toBe('review');
  expect(bounced(world)).toBe('checks failed: check');
  expect(merges(world)).toEqual([]);
});

test('a PR with no checks merges', async () => {
  const world = await approved();
  world.gh.reply('pr checks', "no checks reported on the 'x' branch", 1);
  await world.work();
  expect(step(world)).toBe('done');
});

test('GitHub refusing the merge sends it back to review with why', async () => {
  const world = await approved();
  world.gh.reply('pr merge', 'Pull request is not mergeable: blocked', 1);
  await world.work();
  expect(step(world)).toBe('review');
  expect(bounced(world)).toBe('Pull request is not mergeable: blocked');
  expect(existsSync(join(world.stateDir, 'worktrees', '1'))).toBe(true);
});

test('main moving after approval reruns the gates, then ships', async () => {
  const world = await approved();
  mainMoves(world.repo, 'other.txt', 'other\n');
  await world.work();
  expect(step(world)).toBe('gates');
  for (let index = 0; index < 3; index += 1) {
    await world.work();
  }
  expect(step(world)).toBe('ship');
  await world.work();
  expect(step(world)).toBe('done');
});

test('a conflict after approval needs a fresh review', async () => {
  const world = await approved();
  mainMoves(world.repo, 'feature.txt', 'light\n');
  await world.work();
  await world.work();
  expect(step(world)).toBe('build');
  for (let index = 0; index < 4; index += 1) {
    await world.work();
  }
  expect(step(world)).toBe('review');
});

test('checks Igor cannot read stop the item at ship', async () => {
  const world = await approved();
  world.gh.reply('pr checks', 'HTTP 502: bad gateway', 1);
  await world.work();
  expect(step(world)).toBe('ship');
  expect(stuck(world)).toContain('HTTP 502: bad gateway');
});

test('a repo Igor cannot read stops the item at ship', async () => {
  const world = await approved();
  world.gh.reply('repo view', 'HTTP 401: bad credentials', 1);
  await world.work();
  expect(step(world)).toBe('ship');
  expect(stuck(world)).toContain('HTTP 401: bad credentials');
  expect(merges(world)).toEqual([]);
});

test('a merge whose commit GitHub does not report is still done', async () => {
  const world = await approved();
  world.gh.reply('pr view', '{}');
  await world.work();
  expect(step(world)).toBe('done');
  expect(itemState(world.store, workflow, world.itemId).artifacts.ship).toEqual(
    {
      number: 1,
      url: 'https://github.com/someone/repo/pull/1',
    },
  );
});
