import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { childrenOf, itemState } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { atFeature, feature, trimAt } from './feature-world.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { builds, createWorld, ok, workflow } from './world.ts';

function atTrim(world: World): number {
  atFeature(world);
  git(world.repo, 'branch', 'igor/1-add-a-dark-mode-trim', 'main');
  return trimAt(world, 'build');
}

async function workTimes(
  world: World,
  build: (req: RunRequest) => RunResult,
  times: number,
): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await world.work({
      build,
    });
  }
}

function reasonOf(world: World): string {
  return String(runsOf(world.store, world.itemId, 'feature').at(-1)?.reason);
}

test('once every slice merges a trim child goes to build first', async () => {
  const world = createWorld();
  atFeature(world);
  await world.work();
  const trim = childrenOf(world.store, workflow, world.itemId).find(
    (c) => c.family?.trim === true,
  );
  expect(trim?.step).toBe('build');
  expect(trim?.family?.base).toBe(feature);
  expect(reasonOf(world)).toBe(
    `every slice merged; #${trim?.id} trims the feature`,
  );
});

test('the parent waits on an open trim by name', async () => {
  const world = createWorld();
  atFeature(world);
  const id = trimAt(world, 'review');
  await world.work();
  expect(reasonOf(world)).toBe(`#${id} is trimming the feature`);
});

test('a trim that changes nothing is done without a PR', async () => {
  const world = createWorld();
  const id = atTrim(world);
  const quiet = ok({
    commit: 'refactor: trim the feature',
    pushbacks: [],
    summary: 'Nothing to trim.',
  });
  await workTimes(world, quiet, 2);
  expect(itemState(world.store, workflow, id).step).toBe('done');
  expect(existsSync(join(world.stateDir, 'worktrees', String(id)))).toBe(false);
});

test('a trim graded A waits for human review', async () => {
  const world = createWorld();
  const id = atTrim(world);
  await workTimes(world, builds, 6);
  expect(runsOf(world.store, id, 'pr').at(-1)?.outcome).toBe('success');
  expect(itemState(world.store, workflow, id).step).toBe('review');
});
