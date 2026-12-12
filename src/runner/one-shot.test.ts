import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState, move } from '../item/index.ts';
import { createWorld, ok, spec, step, toBuild, workflow } from './world.ts';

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
  const world = createWorld();
  await toBuild(world);
  const done = await world.work({
    build: builds(revised),
  });
  expect(done?.outcome).toBe('revise');
  expect(step(world)).toBe('approve');
  expect(itemState(world.store, workflow, world.itemId).artifacts.spec).toEqual(
    spec,
  );
  move(world.store, workflow, world.itemId, 'approve');
  expect(step(world)).toBe('build');
  expect(itemState(world.store, workflow, world.itemId).artifacts.spec).toEqual(
    revised,
  );
});

test('a build whose spec is unchanged goes on to gates', async () => {
  const world = createWorld();
  await toBuild(world);
  const done = await world.work({
    build: builds(spec),
  });
  expect(done?.outcome).toBe('success');
  expect(step(world)).toBe('gates');
});

test('pushing back on a proposed spec sends it to brainstorm', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    build: builds(revised),
  });
  move(world.store, workflow, world.itemId, 'pushback');
  expect(step(world)).toBe('brainstorm');
  expect(itemState(world.store, workflow, world.itemId).artifacts.spec).toEqual(
    spec,
  );
});
