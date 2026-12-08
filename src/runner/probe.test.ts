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

function probes(proposed: unknown): (req: RunRequest) => RunResult {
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
    build: probes(revised),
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
    build: probes(spec),
  });
  expect(done?.outcome).toBe('success');
  expect(step(x)).toBe('gates');
});

test('pushing back on a proposed spec sends it to shape', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    build: probes(revised),
  });
  move(x.store, w, x.itemId, 'pushback');
  expect(step(x)).toBe('shape');
  expect(itemState(x.store, w, x.itemId).artifacts.spec).toEqual(spec);
});
