import { expect, test } from 'bun:test';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { childrenOf, itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { cutSlice } from './cut.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { createWorld, ok, spec, step, toBuild, workflow } from './world.ts';

function hookRefuses(world: World): void {
  const hook = join(world.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "lint fails" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
}

function cuts(
  world: World,
  extra: {
    refuse?: boolean;
    spec?: unknown;
  } = {},
): (req: RunRequest) => RunResult {
  return (req) => {
    writeFileSync(join(req.cwd, 'one.txt'), 'one\n');
    cutSlice(
      {
        workflow,
        base: 'main',
        cwd: req.cwd,
        parent: world.itemId,
        store: world.store,
      },
      'feat: the first part',
      'The first part.',
    );
    writeFileSync(join(req.cwd, 'part.txt'), 'part\n');
    if (extra.refuse) {
      hookRefuses(world);
    }
    return ok({
      commit: 'feat: the last part',
      pushbacks: [],
      summary: 'The rest of it.',
      ...(extra.spec === undefined
        ? {}
        : {
            spec: extra.spec,
          }),
    })(req);
  };
}

async function revising(world: World): Promise<void> {
  await toBuild(world);
  await world.work({
    build: cuts(world, {
      spec: {
        ...spec,
        goal: 'A dark mode, per user',
      },
    }),
  });
}

test('a build runs in its own worktree, with the cut hooks', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  const req = world.seen.at(-1);
  expect(req?.cwd).toBe(join(world.stateDir, 'worktrees', '1'));
  expect(req?.cut?.command).toBe('igor hook --item 1 --base main');
  expect(req?.brief).toBe('You build.');
});

test("a build that cut sends what's left as the last slice", async () => {
  const world = createWorld();
  await toBuild(world);
  const done = await world.work({
    build: cuts(world),
  });
  expect(done?.outcome).toBe('sliced');
  const titles = childrenOf(world.store, workflow, world.itemId).map(
    (c) => c.title,
  );
  expect(titles).toEqual([
    'feat: the first part',
    'feat: the last part',
  ]);
  expect(step(world)).toBe('feature');
});

test('a revised spec while cutting asks again, keeping the work', async () => {
  const world = createWorld();
  await revising(world);
  expect(step(world)).toBe('approve');
  const tree = join(world.stateDir, 'worktrees', '1');
  expect(git(tree, 'status', '--porcelain')).toBe('?? part.txt');
  expect(childrenOf(world.store, workflow, world.itemId)).toHaveLength(1);
  move(world.store, workflow, world.itemId, 'approve');
  expect(step(world)).toBe('build');
});

test('the parent waits at feature while its slices are open', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    build: cuts(world),
  });
  const waited = await world.work({});
  expect(waited).toMatchObject({
    itemId: 1,
    outcome: 'recorded',
    step: 'feature',
  });
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
});

test('a last slice the commit hooks refuse is tried again', async () => {
  const world = createWorld();
  await toBuild(world);
  const done = await world.work({
    build: cuts(world, {
      refuse: true,
    }),
  });
  expect(done?.outcome).toBe('recorded');
  const reason = String(runsOf(world.store, 1, 'build').at(-1)?.reason);
  expect(reason).toContain('The commit hooks refused this slice');
  expect(reason).toContain('lint fails');
  expect(step(world)).toBe('build');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
});

test('a build run lists the slices cut so far', async () => {
  const world = createWorld();
  await revising(world);
  move(world.store, workflow, world.itemId, 'approve');
  await world.work({
    build: cuts(world),
  });
  expect(world.seen.at(-1)?.context).toContain(
    'Slices cut so far:\n- slice 1: feat: the first part',
  );
});
