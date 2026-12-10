import { expect, test } from 'bun:test';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { childrenOf, createChild, itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import {
  createWorld,
  happy,
  ok,
  spec,
  step,
  toBuild,
  workflow,
} from './world.ts';

const feature = 'igor/1-add-a-dark-mode-feature';

function slices(write: boolean, extra = {}): (req: RunRequest) => RunResult {
  return (req) => {
    if (write) {
      writeFileSync(join(req.cwd, 'part.txt'), 'part\n');
    }
    return ok({
      commit: 'feat: the last part',
      pushbacks: [],
      summary: 'The rest of it.',
      ...extra,
    })(req);
  };
}

async function toSlice(world: World): Promise<void> {
  await toBuild(world);
  await world.work({
    ...happy,
    build: (req) => {
      writeFileSync(join(req.cwd, 'big.txt'), 'line\n'.repeat(401));
      return happy.build?.(req) ?? ok({})(req);
    },
  });
}

test('slicing starts from main, with cut hooks and a reference', async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(true),
  });
  const req = world.seen.at(-1);
  expect(req?.cwd).toBe(join(world.stateDir, 'worktrees', '1-slices'));
  expect(req?.cut?.command).toBe('igor hook --item 1 --base main');
  expect(req?.brief).toBe('You slice.');
  const reference = join(world.stateDir, 'items', '1', 'reference.diff');
  expect(req?.context).toContain(reference);
  expect(readFileSync(reference, 'utf8')).toContain('+line');
  expect(existsSync(join(req?.cwd ?? '', 'big.txt'))).toBe(false);
});

test('the feature branch is pushed from main before slicing', async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(true),
  });
  const pushed = git(
    world.repo,
    'ls-remote',
    'origin',
    `refs/heads/${feature}`,
  );
  expect(pushed.split('\t')[0]).toBe(git(world.repo, 'rev-parse', 'main'));
});

test("what's left uncut when the run ends becomes the last slice", async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(true),
  });
  const [last] = childrenOf(world.store, workflow, world.itemId);
  expect(last?.title).toBe('feat: the last part');
  expect(step(world)).toBe('feature');
});

test('a slice build that cuts nothing stops', async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(false),
  });
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'slice run failed: the slice build cut no slices',
  );
});

test('a revised spec while slicing asks again, keeping the work', async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(true, {
      spec: {
        ...spec,
        goal: 'A dark mode, per user',
      },
    }),
  });
  expect(step(world)).toBe('approve');
  const tree = join(world.stateDir, 'worktrees', '1-slices');
  expect(existsSync(join(tree, 'part.txt'))).toBe(true);
  move(world.store, workflow, world.itemId, 'approve');
  expect(step(world)).toBe('build');
});

test('the parent waits at feature while its slices are open', async () => {
  const world = createWorld();
  await toSlice(world);
  await world.work({
    slice: slices(true),
  });
  const waited = await world.work({});
  expect(waited).toMatchObject({
    itemId: 1,
    outcome: 'recorded',
    step: 'feature',
  });
  expect(step(world)).toBe('feature');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
});

test('a last slice the commit hooks refuse is tried again', async () => {
  const world = createWorld();
  await toSlice(world);
  const hook = join(world.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "lint fails" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const done = await world.work({
    slice: slices(true),
  });
  expect(done?.outcome).toBe('recorded');
  expect(String(runsOf(world.store, 1, 'slice').at(-1)?.reason)).toContain(
    'lint fails',
  );
  expect(step(world)).toBe('slice');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
});

test('a slice run lists the slices cut so far', async () => {
  const world = createWorld();
  await toSlice(world);
  createChild(world.store, workflow, {
    base: feature,
    branch: 'igor/1-add-a-dark-mode-1',
    merges: [],
    parent: world.itemId,
    slice: 1,
    step: 'gates',
    summary: 'The first part.',
    title: 'feat: the first part',
  });
  await world.work({
    slice: slices(true),
  });
  expect(world.seen.at(-1)?.context).toContain(
    'Slices cut so far:\n- slice 1: feat: the first part',
  );
});
