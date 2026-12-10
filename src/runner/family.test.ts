import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createChild, itemState } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { abandonItem } from './index.ts';
import type { World } from './world.ts';
import { workflow as w, createWorld as world } from './world.ts';

const feature = 'igor/1-add-a-dark-mode-feature';

function commitOn(x: World, branch: string, file: string): void {
  git(x.repo, 'switch', '-q', branch);
  writeFileSync(join(x.repo, file), `${file}\n`);
  git(x.repo, 'add', file);
  git(x.repo, 'commit', '-q', '-m', `feat: ${file}`);
  git(x.repo, 'push', '-q', 'origin', branch);
}

function sliceOne(x: World): number {
  git(x.repo, 'branch', feature, 'main');
  git(x.repo, 'push', '-q', 'origin', feature);
  git(x.repo, 'branch', 'igor/slice-1', 'main');
  commitOn(x, 'igor/slice-1', 'slice.txt');
  commitOn(x, feature, 'later.txt');
  git(x.repo, 'switch', '-q', 'operator');
  return createChild(x.store, w, {
    base: feature,
    branch: 'igor/slice-1',
    merges: [],
    parent: x.itemId,
    slice: 1,
    step: 'gates',
    summary: 'The first slice.',
    title: 'Slice one',
  });
}

async function toChildPr(x: World): Promise<number> {
  const id = sliceOne(x);
  await x.work();
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  return id;
}

test('gates merge the slice base in, not main', async () => {
  const x = world();
  const id = sliceOne(x);
  await x.work();
  await x.work();
  const tree = join(x.stateDir, 'worktrees', String(id));
  expect(existsSync(join(tree, 'later.txt'))).toBe(true);
  expect(itemState(x.store, w, id).step).toBe('proof');
});

test("a slice's PR is opened against its base", async () => {
  const x = world();
  const id = await toChildPr(x);
  const create = x.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args.slice(0, 6)).toEqual([
    'pr',
    'create',
    '--base',
    feature,
    '--head',
    'igor/slice-1',
  ]);
  expect(itemState(x.store, w, id).step).toBe('review');
});

test('abandoning a parent abandons its open children', () => {
  const x = world();
  const id = sliceOne(x);
  abandonItem(
    {
      ghBin: x.gh.bin,
      stateDir: x.stateDir,
      store: x.store,
    },
    x.itemId,
    'not now',
    false,
  );
  expect(itemState(x.store, w, id).abandoned).toBe('not now');
});
