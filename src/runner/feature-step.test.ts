import { expect, test } from 'bun:test';
import { createChild, itemState, move, settle } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { runsOf } from './record.ts';
import type { World } from './world.ts';
import { step, w, world } from './world.ts';

const feature = 'igor/1-add-a-dark-mode-feature';

function atFeature(x: World): void {
  for (const outcome of [
    'success',
    'approve',
    'oversized',
    'success',
  ] as const) {
    move(x.store, w, x.itemId, outcome);
  }
  git(x.repo, 'push', '-q', 'origin', `main:refs/heads/${feature}`);
}

function doneSlice(x: World, n: number): number {
  const id = createChild(x.store, w, {
    base: feature,
    branch: `igor/1-add-a-dark-mode-${n}`,
    merges: [],
    parent: x.itemId,
    slice: n,
    step: 'pr',
    summary: `Slice ${n}.`,
    title: `feat: slice ${n}`,
  });
  settle(x.store, w, id, {
    number: 40 + n,
    url: `https://example.com/pull/${40 + n}`,
  });
  for (const outcome of [
    'success',
    'approve',
    'success',
  ] as const) {
    move(x.store, w, id, outcome);
  }
  return id;
}

function verbs(x: World): string[] {
  return x.gh.calls().map((c) => c.args.slice(0, 2).join(' '));
}

test('once every slice is done the feature PR merges on green', async () => {
  const x = world();
  atFeature(x);
  doneSlice(x, 1);
  doneSlice(x, 2);
  await x.work();
  const create = x.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args.slice(2, 6)).toEqual([
    '--base',
    'main',
    '--head',
    feature,
  ]);
  expect(create?.stdin).toContain('- #41 feat: slice 1');
  expect(create?.stdin).toContain('- #42 feat: slice 2');
  expect(verbs(x)).toContain('pr merge');
  expect(step(x)).toBe('done');
});

test('pending checks on the feature PR wait', async () => {
  const x = world();
  atFeature(x);
  doneSlice(x, 1);
  x.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'pending',
        name: 'check',
      },
    ]),
  );
  await x.work();
  expect(runsOf(x.store, x.itemId, 'feature').at(-1)?.reason).toBe(
    'waiting on checks',
  );
  expect(step(x)).toBe('feature');
  expect(itemState(x.store, w, x.itemId).stuck).toBeNull();
  expect(verbs(x)).not.toContain('pr merge');
});

test('failed checks on the feature PR stop it with their names', async () => {
  const x = world();
  atFeature(x);
  doneSlice(x, 1);
  x.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'fail',
        name: 'check',
      },
    ]),
  );
  await x.work();
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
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
    const x = world();
    atFeature(x);
    doneSlice(x, 1);
    x.gh.reply(command, out, 1);
    await x.work();
    expect(itemState(x.store, w, x.itemId).stuck).toContain(out);
  }
});
