import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import type { World } from './world.ts';
import { step, stuck, toReview, w, world } from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

const mergeSha = 'f00dfeed00000000000000000000000000000000';

async function approved(): Promise<World> {
  const x = world();
  await toReview(x);
  move(x.store, w, x.itemId, 'approve');
  return x;
}

function merges(x: World): string[][] {
  return x.gh
    .calls()
    .filter((c) => c.args[1] === 'merge')
    .map((c) => c.args);
}

function bounced(x: World): string | undefined {
  return itemState(x.store, w, x.itemId).bounced?.reason;
}

test('an approved item merges its PR and is done', async () => {
  const x = await approved();
  const head = git(x.repo, 'rev-parse', branch);
  expect(await x.work()).toMatchObject({
    outcome: 'success',
    step: 'ship',
  });
  expect(step(x)).toBe('done');
  expect(merges(x)).toEqual([
    [
      'pr',
      'merge',
      '1',
      '--merge',
      '--match-head-commit',
      head,
    ],
  ]);
  expect(itemState(x.store, w, x.itemId).artifacts.ship).toEqual({
    number: 1,
    sha: mergeSha,
    url: 'https://github.com/someone/repo/pull/1',
  });
});

test('Igor merges the way the repo allows', async () => {
  const x = await approved();
  x.gh.reply(
    'repo view',
    JSON.stringify({
      mergeCommitAllowed: false,
      rebaseMergeAllowed: true,
      squashMergeAllowed: true,
    }),
  );
  await x.work();
  expect(merges(x)[0]?.[3]).toBe('--squash');
});

test('Igor rebases when the repo allows nothing else', async () => {
  const x = await approved();
  x.gh.reply(
    'repo view',
    JSON.stringify({
      mergeCommitAllowed: false,
      rebaseMergeAllowed: true,
      squashMergeAllowed: false,
    }),
  );
  await x.work();
  expect(merges(x)[0]?.[3]).toBe('--rebase');
});

test('a merged item leaves no worktree or local branch behind', async () => {
  const x = await approved();
  await x.work();
  expect(existsSync(join(x.stateDir, 'worktrees', '1'))).toBe(false);
  expect(existsSync(join(x.stateDir, 'scratch', '1'))).toBe(false);
  expect(git(x.repo, 'branch', '--list', branch)).toBe('');
  expect(git(x.repo, 'worktree', 'list')).not.toContain(x.stateDir);
  expect(git(x.repo, 'ls-remote', 'origin', branch)).toContain(branch);
});

test('ship waits while the checks are still running', async () => {
  const x = await approved();
  x.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pending',
        name: 'check',
      },
    ]),
    8,
  );
  expect((await x.work())?.outcome).toBe('recorded');
  expect(step(x)).toBe('ship');
  expect(stuck(x)).toBeNull();
  expect(merges(x)).toEqual([]);
  expect(await x.work()).toBeNull();
  x.clock.now = new Date(x.clock.now.getTime() + 60 * 1000);
  x.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pass',
        name: 'check',
      },
    ]),
  );
  await x.work();
  expect(step(x)).toBe('done');
});

test('a failed check sends the item back to review, naming it', async () => {
  const x = await approved();
  x.gh.reply(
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
  await x.work();
  expect(step(x)).toBe('review');
  expect(bounced(x)).toBe('checks failed: check');
  expect(merges(x)).toEqual([]);
});

test('a PR with no checks merges', async () => {
  const x = await approved();
  x.gh.reply('pr checks', "no checks reported on the 'x' branch", 1);
  await x.work();
  expect(step(x)).toBe('done');
});

test('GitHub refusing the merge sends it back to review with why', async () => {
  const x = await approved();
  x.gh.reply('pr merge', 'Pull request is not mergeable: blocked', 1);
  await x.work();
  expect(step(x)).toBe('review');
  expect(bounced(x)).toBe('Pull request is not mergeable: blocked');
  expect(existsSync(join(x.stateDir, 'worktrees', '1'))).toBe(true);
});

test('main moving after approval reruns the gates, then ships', async () => {
  const x = await approved();
  mainMoves(x.repo, 'other.txt', 'other\n');
  await x.work();
  expect(step(x)).toBe('gates');
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  expect(step(x)).toBe('ship');
  await x.work();
  expect(step(x)).toBe('done');
});

test('a conflict after approval needs a fresh review', async () => {
  const x = await approved();
  mainMoves(x.repo, 'feature.txt', 'light\n');
  await x.work();
  await x.work();
  expect(step(x)).toBe('build');
  for (let i = 0; i < 4; i += 1) {
    await x.work();
  }
  expect(step(x)).toBe('review');
});

test('checks Igor cannot read stop the item at ship', async () => {
  const x = await approved();
  x.gh.reply('pr checks', 'HTTP 502: bad gateway', 1);
  await x.work();
  expect(step(x)).toBe('ship');
  expect(stuck(x)).toContain('HTTP 502: bad gateway');
});

test('a repo Igor cannot read stops the item at ship', async () => {
  const x = await approved();
  x.gh.reply('repo view', 'HTTP 401: bad credentials', 1);
  await x.work();
  expect(step(x)).toBe('ship');
  expect(stuck(x)).toContain('HTTP 401: bad credentials');
  expect(merges(x)).toEqual([]);
});

test('a merge whose commit GitHub does not report is still done', async () => {
  const x = await approved();
  x.gh.reply('pr view', '{}');
  await x.work();
  expect(step(x)).toBe('done');
  expect(itemState(x.store, w, x.itemId).artifacts.ship).toEqual({
    number: 1,
    url: 'https://github.com/someone/repo/pull/1',
  });
});
