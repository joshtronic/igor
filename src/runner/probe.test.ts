import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState, move } from '../item/index.ts';
import { ok, spec, step, toBuild, w, world } from './world.ts';

const revised = {
  ...spec,
  goal: 'A dark mode, stored per user',
};

function builds(proposed: unknown): (req: RunRequest) => RunResult {
  return (req) => {
    writeFileSync(join(req.cwd, 'feature.txt'), 'dark\n');
    return ok({
      commit: 'feat: start the dark mode',
      pushbacks: [],
      spec: proposed,
      summary: 'Started; the setting has to be per user.',
      surprises: [
        {
          file: 'src/settings.ts',
          note: 'settings are per user, not global',
        },
      ],
    })(req);
  };
}

test('a build proposing a new spec keeps its code and asks again', async () => {
  const x = world();
  await toBuild(x);
  const done = await x.work({
    build: builds(revised),
  });
  expect(done?.outcome).toBe('revise');
  expect(step(x)).toBe('approve');
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(spec);
  move(x.store, w, x.itemId, 'approve');
  expect(step(x)).toBe('build');
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(revised);
});

test('a build whose spec is unchanged goes on to gates', async () => {
  const x = world();
  await toBuild(x);
  const done = await x.work({
    build: builds(spec),
  });
  expect(done?.outcome).toBe('success');
  expect(step(x)).toBe('gates');
});

test('pushing back on a proposed spec sends it to shape', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    build: builds(revised),
  });
  move(x.store, w, x.itemId, 'pushback');
  expect(step(x)).toBe('shape');
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(spec);
});

function big(req: RunRequest): RunResult {
  const many = Array.from(
    {
      length: 401,
    },
    (_, i) => `line ${i}`,
  );
  writeFileSync(join(req.cwd, 'big.txt'), `${many.join('\n')}\n`);
  return ok({
    commit: 'feat: too much',
    pushbacks: [],
    summary: 'Ran out of room.',
  })(req);
}

test('a one-shot runs with no cap on its edits', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  expect(Object.keys(x.seen.at(-1) ?? {})).not.toContain('cap');
});

test('a one-shot past 400 lines stops as oversized', async () => {
  const x = world();
  await toBuild(x);
  const done = await x.work({
    build: big,
  });
  expect(done?.outcome).toBe('recorded');
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
    'build run failed: the one-shot is 401 lines, past 400',
  );
});

test('a one-shot past 400 lines that revises the spec asks again', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    build: (req) => {
      big(req);
      return builds(revised)(req);
    },
  });
  expect(step(x)).toBe('approve');
});
