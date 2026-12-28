import { expect, test } from 'bun:test';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  childrenOf,
  createChild,
  itemState,
  move,
  settle,
} from '../item/index.ts';
import { git } from '../testing/index.ts';
import { atFeature, feature, trimAt } from './feature-world.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { createWorld, step, workflow } from './world.ts';

function doneSlice(world: World, sliceNumber: number): number {
  const id = createChild(world.store, workflow, {
    base: feature,
    branch: `igor/1-add-a-dark-mode-${sliceNumber}`,
    merges: [],
    parent: world.itemId,
    slice: sliceNumber,
    step: 'pr',
    summary: `Slice ${sliceNumber}.`,
    title: `feat: slice ${sliceNumber}`,
  });
  settle(world.store, workflow, id, {
    number: 40 + sliceNumber,
    url: `https://example.com/pull/${40 + sliceNumber}`,
  });
  for (const outcome of [
    'success',
    'approve',
    'success',
  ] as const) {
    move(world.store, workflow, id, outcome);
  }
  return id;
}

function trimmed(world: World): void {
  move(world.store, workflow, trimAt(world, 'build'), 'nothing');
}

function verbs(world: World): string[] {
  return world.gh.calls().map((c) => c.args.slice(0, 2).join(' '));
}

async function landApproved(world: World): Promise<void> {
  await world.work();
  move(world.store, workflow, world.itemId, 'approve');
  await world.work();
}

test('a green feature PR waits for you at land', async () => {
  const world = createWorld();
  atFeature(world);
  doneSlice(world, 1);
  trimmed(world);
  await world.work();
  expect(step(world)).toBe('land');
  expect(verbs(world)).not.toContain('pr merge');
});

test('once you approve it the feature PR merges on green', async () => {
  const world = createWorld();
  atFeature(world);
  doneSlice(world, 1);
  doneSlice(world, 2);
  trimmed(world);
  await landApproved(world);
  const create = world.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args.slice(2, 6)).toEqual([
    '--base',
    'main',
    '--head',
    feature,
  ]);
  expect(create?.stdin).toContain('- #41 feat: slice 1');
  expect(create?.stdin).toContain('- #42 feat: slice 2');
  expect(verbs(world)).toContain('pr merge');
  expect(step(world)).toBe('done');
});

test('pending checks on the feature PR wait', async () => {
  const world = createWorld();
  atFeature(world);
  doneSlice(world, 1);
  trimmed(world);
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pending',
        name: 'check',
      },
    ]),
  );
  await world.work();
  expect(runsOf(world.store, world.itemId, 'feature').at(-1)?.reason).toBe(
    'waiting on checks',
  );
  expect(step(world)).toBe('feature');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
  expect(verbs(world)).not.toContain('pr merge');
});

test('failed checks on the feature PR stop it with their names', async () => {
  const world = createWorld();
  atFeature(world);
  doneSlice(world, 1);
  trimmed(world);
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'fail',
        name: 'check',
      },
    ]),
  );
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'feature run failed: checks failed on the feature PR: check',
  );
});

test('a refused merge, failed open or unreadable checks stop it', async () => {
  for (const [command, out] of [
    [
      'pr merge',
      'Pull request is not mergeable: blocked',
    ],
    [
      'pr create',
      'HTTP 401: bad credentials',
    ],
    [
      'pr checks',
      'HTTP 502: bad gateway',
    ],
  ] as const) {
    const world = createWorld();
    atFeature(world);
    doneSlice(world, 1);
    trimmed(world);
    world.gh.reply(command, out, 1);
    await (command === 'pr merge' ? landApproved(world) : world.work());
    expect(itemState(world.store, workflow, world.itemId).stuck).toContain(out);
  }
});

function commitTo(
  world: World,
  branch: string,
  text: string,
  file = 'shared.txt',
): string {
  git(world.repo, 'fetch', '-q', 'origin');
  git(world.repo, 'switch', '-q', '-C', 'scratch', `origin/${branch}`);
  writeFileSync(join(world.repo, file), `${text}\n`);
  git(world.repo, 'add', file);
  git(world.repo, 'commit', '-q', '-m', `feat: ${text}`);
  git(world.repo, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  const sha = git(world.repo, 'rev-parse', 'HEAD');
  git(world.repo, 'switch', '-q', 'operator');
  return sha;
}

function openSlice(world: World): void {
  createChild(world.store, workflow, {
    base: feature,
    branch: 'igor/1-add-a-dark-mode-1',
    merges: [],
    parent: world.itemId,
    slice: 1,
    step: 'review',
    summary: 'Slice 1.',
    title: 'feat: slice 1',
  });
}

test('the feature branch takes a clean merge of main', async () => {
  const world = createWorld();
  atFeature(world);
  openSlice(world);
  for (const text of [
    'later',
    'later still',
  ]) {
    const sha = commitTo(world, 'main', text);
    world.clock.now = new Date(world.clock.now.getTime() + 120_000);
    await world.work();
    git(world.repo, 'fetch', '-q', 'origin');
    expect(git(world.repo, 'branch', '-r', '--contains', sha)).toContain(
      feature,
    );
  }
  expect(step(world)).toBe('feature');
});

test('a merge of main the commit hooks refuse stops the parent', async () => {
  const world = createWorld();
  atFeature(world);
  commitTo(world, feature, 'apart', 'apart.txt');
  commitTo(world, 'main', 'later');
  const hook = join(world.repo, '.git', 'hooks', 'commit-msg');
  writeFileSync(hook, '#!/bin/sh\necho "bad message" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toContain(
    'bad message',
  );
});

test('a conflict with main becomes a child that goes to build', async () => {
  const world = createWorld();
  atFeature(world);
  openSlice(world);
  commitTo(world, feature, 'from the feature');
  commitTo(world, 'main', 'from main');
  await world.work();
  const sync = childrenOf(world.store, workflow, world.itemId).at(-1);
  expect(sync?.family).toMatchObject({
    base: feature,
    merges: [
      'main',
    ],
    slice: null,
  });
  expect(sync?.title).toBe('chore: merge main into the feature');
  await world.work();
  expect(itemState(world.store, workflow, sync?.id ?? 0).step).toBe('build');
  world.clock.now = new Date(world.clock.now.getTime() + 120_000);
  await world.work();
  expect(childrenOf(world.store, workflow, world.itemId)).toHaveLength(2);
});

test('the parent says how many slices have merged', async () => {
  const world = createWorld();
  atFeature(world);
  doneSlice(world, 1);
  openSlice(world);
  await world.work();
  expect(
    String(runsOf(world.store, world.itemId, 'feature').at(-1)?.reason),
  ).toBe('1 of 2 slices merged');
});
