import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState, retry } from '../item/index.ts';
import { git, hook, mainMoves, setMerge } from '../testing/index.ts';
import type { World } from './world.ts';
import {
  createWorld,
  happy,
  ok,
  step,
  stuck,
  toBuild,
  workflow,
} from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

function resolves(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'feature.txt'), 'dark and light\n');
  return ok({
    commit: 'fix: keep both modes',
    pushbacks: [],
    summary: 'Kept both.',
  })(req);
}

test('the item branch starts from origin, not the local checkout', async () => {
  const world = createWorld();
  mainMoves(world.repo, 'later.txt', 'later\n');
  git(world.repo, 'fetch', '-q', 'origin');
  await toBuild(world);
  await world.work();
  expect(git(world.repo, 'show', `${branch}:later.txt`)).toBe('later');
});

test('gates merge a main that moved, then gate the merged branch', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  mainMoves(world.repo, 'other.txt', 'other\n');
  await world.work();
  expect(step(world)).toBe('proof');
  expect(git(world.repo, 'show', `${branch}:other.txt`)).toBe('other');
  await world.work();
  expect(
    itemState(world.store, workflow, world.itemId).artifacts.proof,
  ).toMatchObject({
    files: 1,
  });
});

test('a conflict with main goes back to build, naming the files', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  mainMoves(world.repo, 'feature.txt', 'light\n');
  expect(await world.work()).toMatchObject({
    outcome: 'fail',
    reason: 'conflicts with main in feature.txt',
    step: 'gates',
  });
  expect(step(world)).toBe('build');
  expect(stuck(world)).toBeNull();
});

test('the build resolves the conflict, and Igor ends the merge', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  mainMoves(world.repo, 'feature.txt', 'light\n');
  await world.work();
  await world.work({
    ...happy,
    build: resolves,
  });
  expect(world.seen.at(-1)?.context).toContain(
    'These files conflict with main: feature.txt',
  );
  const wt = join(world.stateDir, 'worktrees', '1');
  expect(readFileSync(join(wt, 'feature.txt'), 'utf8')).toBe(
    'dark and light\n',
  );
  expect(
    git(wt, 'rev-list', '--parents', '-1', 'HEAD').split(' '),
  ).toHaveLength(3);
  await world.work();
  expect(step(world)).toBe('proof');
});

test('a build that leaves conflict markers stops the item', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  mainMoves(world.repo, 'feature.txt', 'light\n');
  await world.work();
  const untouched = ok({
    commit: 'chore: nothing',
    pushbacks: [],
    summary: 'Did nothing.',
  });
  expect(
    (
      await world.work({
        ...happy,
        build: untouched,
      })
    )?.outcome,
  ).toBe('recorded');
  expect(step(world)).toBe('build');
  expect(stuck(world)).toContain('conflict markers left in feature.txt');
});

test('an origin that cannot be reached stops the item at gates', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  git(world.repo, 'remote', 'set-url', 'origin', join(world.repo, 'gone.git'));
  expect((await world.work())?.outcome).toBe('recorded');
  expect(step(world)).toBe('gates');
  expect(stuck(world)).toContain('gone.git');
});

async function moved(world: World): Promise<void> {
  await toBuild(world);
  await world.work();
  mainMoves(world.repo, 'other.txt', 'other\n');
  await world.work();
}

function subject(world: World): string {
  return git(world.repo, 'log', '-1', '--format=%s', branch);
}

test("gates merge main with Igor's merge message", async () => {
  const world = createWorld();
  await moved(world);
  expect(subject(world)).toBe('chore: merge main');
});

test('the config can name its own merge message', async () => {
  const world = createWorld();
  setMerge(world.repo, 'Merge {base} into this branch');
  await moved(world);
  expect(subject(world)).toBe('Merge main into this branch');
});

test('a hook refusing the merge message stops the item at gates', async () => {
  const world = createWorld();
  hook(
    world.repo,
    'commit-msg',
    'grep -q "^chore: merge" "$1" && { echo "no chores" >&2; exit 1; }; exit 0',
  );
  await moved(world);
  expect(step(world)).toBe('gates');
  expect(stuck(world)).toContain('no chores');
  expect(stuck(world)).toContain('edit "merge" in .igor/config.json');
  const wt = join(world.stateDir, 'worktrees', '1');
  expect(existsSync(join(wt, '.git'))).toBe(true);
  expect(git(wt, 'status', '--porcelain')).toBe('');
  setMerge(world.repo, 'Merge {base}');
  retry(world.store, workflow, world.itemId, 'renamed the merge message');
  await world.work();
  expect(step(world)).toBe('proof');
  expect(subject(world)).toBe('Merge main');
});
