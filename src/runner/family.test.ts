import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createChild, itemState, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem } from './index.ts';
import type { World } from './world.ts';
import { createWorld, specced, workflow } from './world.ts';

const feature = 'igor/1-add-a-dark-mode-feature';

function commitOn(world: World, branch: string, file: string): void {
  git(world.repo, 'switch', '-q', branch);
  writeFileSync(join(world.repo, file), `${file}\n`);
  git(world.repo, 'add', file);
  git(world.repo, 'commit', '-q', '-m', `feat: ${file}`);
  git(world.repo, 'push', '-q', 'origin', branch);
}

function sliceOne(world: World): number {
  git(world.repo, 'branch', feature, 'main');
  git(world.repo, 'push', '-q', 'origin', feature);
  git(world.repo, 'branch', 'igor/slice-1', 'main');
  commitOn(world, 'igor/slice-1', 'slice.txt');
  commitOn(world, feature, 'later.txt');
  git(world.repo, 'switch', '-q', 'operator');
  return createChild(world.store, workflow, {
    base: feature,
    branch: 'igor/slice-1',
    merges: [],
    parent: world.itemId,
    slice: 1,
    step: 'gates',
    summary: 'The first slice.',
    title: 'Slice one',
  });
}

async function toChildPr(world: World): Promise<number> {
  const id = sliceOne(world);
  createChild(world.store, workflow, {
    base: 'igor/slice-1',
    branch: 'igor/slice-2',
    merges: [],
    parent: world.itemId,
    slice: 2,
    step: 'gates',
    summary: 'The second slice.',
    title: 'Slice two',
  });
  for (const outcome of [
    'success',
    'approve',
    'go',
    'sliced',
  ] as const) {
    move(world.store, workflow, world.itemId, outcome);
  }
  await world.work();
  for (let i = 0; i < 4; i += 1) {
    await world.work();
  }
  return id;
}

test('gates merge the slice base in, not main', async () => {
  const world = createWorld();
  specced(world);
  const id = sliceOne(world);
  await world.work();
  const tree = join(world.stateDir, 'worktrees', String(id));
  expect(existsSync(join(tree, 'later.txt'))).toBe(true);
  expect(itemState(world.store, workflow, id).step).toBe('proof');
});

test("a slice's PR is opened against its base", async () => {
  const world = createWorld();
  const id = await toChildPr(world);
  const create = world.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args.slice(0, 8)).toEqual([
    'pr',
    'create',
    '--base',
    feature,
    '--head',
    'igor/slice-1',
    '--title',
    'Slice one (1/2)',
  ]);
  expect(itemState(world.store, workflow, id).artifacts.pr).toBeDefined();
});

test('a slice graded A ships to its base without your review', async () => {
  const world = createWorld();
  const id = await toChildPr(world);
  expect(itemState(world.store, workflow, id).step).toBe('ship');
});

test('abandoning a parent abandons its open children', () => {
  const world = createWorld();
  const id = sliceOne(world);
  abandonItem(
    {
      ghBin: world.gh.bin,
      stateDir: world.stateDir,
      store: world.store,
    },
    world.itemId,
    'not now',
    false,
  );
  expect(itemState(world.store, workflow, id).abandoned).toBe('not now');
});
