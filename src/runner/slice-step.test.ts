import { expect, test } from 'bun:test';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { childrenOf, createChild, itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import {
  happy,
  ok,
  spec,
  step,
  toBuild,
  workflow as w,
  createWorld as world,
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

async function toSlice(x: World): Promise<void> {
  await toBuild(x);
  await x.work({
    ...happy,
    build: (req) => {
      writeFileSync(join(req.cwd, 'big.txt'), 'line\n'.repeat(401));
      return happy.build?.(req) ?? ok({})(req);
    },
  });
}

test('slicing starts from main, with cut hooks and a reference', async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(true),
  });
  const req = x.seen.at(-1);
  expect(req?.cwd).toBe(join(x.stateDir, 'worktrees', '1-slices'));
  expect(req?.cut?.command).toBe('igor hook --item 1');
  expect(req?.brief).toBe('You slice.');
  const reference = join(x.stateDir, 'items', '1', 'reference.diff');
  expect(req?.context).toContain(reference);
  expect(readFileSync(reference, 'utf8')).toContain('+line');
  expect(existsSync(join(req?.cwd ?? '', 'big.txt'))).toBe(false);
});

test('the feature branch is pushed from main before slicing', async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(true),
  });
  const pushed = git(x.repo, 'ls-remote', 'origin', `refs/heads/${feature}`);
  expect(pushed.split('\t')[0]).toBe(git(x.repo, 'rev-parse', 'main'));
});

test("what's left uncut when the run ends becomes the last slice", async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(true),
  });
  const [last] = childrenOf(x.store, w, x.itemId);
  expect(last?.title).toBe('feat: the last part');
  expect(step(x)).toBe('feature');
});

test('a slice build that cuts nothing stops', async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(false),
  });
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
    'slice run failed: the slice build cut no slices',
  );
});

test('a revised spec while slicing asks again, keeping the work', async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(true, {
      spec: {
        ...spec,
        goal: 'A dark mode, per user',
      },
    }),
  });
  expect(step(x)).toBe('approve');
  const tree = join(x.stateDir, 'worktrees', '1-slices');
  expect(existsSync(join(tree, 'part.txt'))).toBe(true);
  move(x.store, w, x.itemId, 'approve');
  expect(step(x)).toBe('build');
});

test('the parent waits at feature while its slices are open', async () => {
  const x = world();
  await toSlice(x);
  await x.work({
    slice: slices(true),
  });
  const waited = await x.work({});
  expect(waited).toMatchObject({
    itemId: 1,
    outcome: 'recorded',
    step: 'feature',
  });
  expect(step(x)).toBe('feature');
  expect(itemState(x.store, w, x.itemId).stuck).toBeNull();
});

test('a last slice the commit hooks refuse is tried again', async () => {
  const x = world();
  await toSlice(x);
  const hook = join(x.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "lint fails" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const done = await x.work({
    slice: slices(true),
  });
  expect(done?.outcome).toBe('recorded');
  expect(String(runsOf(x.store, 1, 'slice').at(-1)?.reason)).toContain(
    'lint fails',
  );
  expect(step(x)).toBe('slice');
  expect(itemState(x.store, w, x.itemId).stuck).toBeNull();
});

test('a slice run lists the slices cut so far', async () => {
  const x = world();
  await toSlice(x);
  createChild(x.store, w, {
    base: feature,
    branch: 'igor/1-add-a-dark-mode-1',
    merges: [],
    parent: x.itemId,
    slice: 1,
    step: 'gates',
    summary: 'The first part.',
    title: 'feat: the first part',
  });
  await x.work({
    slice: slices(true),
  });
  expect(x.seen.at(-1)?.context).toContain(
    'Slices cut so far:\n- slice 1: feat: the first part',
  );
});
