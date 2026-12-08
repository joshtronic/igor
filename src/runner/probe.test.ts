import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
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

test('a build runs with a 400-line cap on its edits', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  expect(x.seen.at(-1)?.cap).toEqual({
    base: 'origin/main',
    lines: 400,
  });
});

test('the first build past 400 lines goes to shape to be split', async () => {
  const x = world();
  await toBuild(x);
  const done = await x.work({
    build: big,
  });
  expect(done?.outcome).toBe('capped');
  expect(step(x)).toBe('shape');
});

test('a later build past 400 lines stops the item', async () => {
  const x = world();
  await toBuild(x);
  x.store.append({
    data: {
      result: {
        ok: true,
        outcome: 'success',
      },
      step: 'build',
    },
    itemId: x.itemId,
    type: 'run.recorded',
  });
  await x.work({
    build: big,
  });
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
    'build run failed: the build passed 400 lines',
  );
});

test('shape after a capped build is asked to split it', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    build: (req) => {
      big(req);
      return ok({
        commit: 'feat: too much',
        pushbacks: [],
        summary: 'Ran out of room.',
        surprises: [
          {
            file: 'big.txt',
            note: 'bigger than it looked',
          },
        ],
      })(req);
    },
  });
  await x.work();
  const context = x.seen.at(-1)?.context ?? '';
  expect(context).toContain('The first build passed the 400-line cap');
  expect(context).toContain('- big.txt (401)');
  expect(context).toContain('- big.txt: bigger than it looked');
});

test('slice 1 starts from the probe, keeping only its own files', async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    build: (req) => {
      writeFileSync(join(req.cwd, 'feature.txt'), 'dark\n');
      return big(req);
    },
  });
  await x.work({
    shape: ok({
      ...spec,
      slices: [
        {
          spec,
          files: [
            'feature.txt',
          ],
          title: 'The feature',
        },
        {
          spec,
          files: [
            'big.txt',
          ],
          title: 'The rest',
        },
      ],
    }),
  });
  move(x.store, w, x.itemId, 'approve');
  const kept: boolean[] = [];
  await x.work({
    build: (req) => {
      kept.push(
        existsSync(join(req.cwd, 'feature.txt')),
        existsSync(join(req.cwd, 'big.txt')),
      );
      return ok({
        commit: 'feat: the feature',
        pushbacks: [],
        summary: 'Done.',
      })(req);
    },
  });
  expect(kept).toEqual([
    true,
    false,
  ]);
});
