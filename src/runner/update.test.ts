import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState } from '../item/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import { happy, ok, step, stuck, toBuild, w, world } from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

function resolves(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'feature.txt'), 'dark and light\n');
  return ok({
    pushbacks: [],
    summary: 'Kept both.',
  })(req);
}

test('the item branch starts from origin, not the local checkout', async () => {
  const x = world();
  mainMoves(x.repo, 'later.txt', 'later\n');
  git(x.repo, 'fetch', '-q', 'origin');
  await toBuild(x);
  await x.work();
  expect(git(x.repo, 'show', `${branch}:later.txt`)).toBe('later');
});

test('gates merge a main that moved, then gate the merged branch', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  mainMoves(x.repo, 'other.txt', 'other\n');
  await x.work();
  expect(step(x)).toBe('proof');
  expect(git(x.repo, 'show', `${branch}:other.txt`)).toBe('other');
  await x.work();
  expect(itemState(x.store, w, x.itemId).artifacts.proof).toMatchObject({
    files: 1,
  });
});

test('a conflict with main goes back to build, naming the files', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  mainMoves(x.repo, 'feature.txt', 'light\n');
  expect(await x.work()).toMatchObject({
    outcome: 'fail',
    reason: 'conflicts with main in feature.txt',
    step: 'gates',
  });
  expect(step(x)).toBe('build');
  expect(stuck(x)).toBeNull();
});

test('the build resolves the conflict, and Igor ends the merge', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  mainMoves(x.repo, 'feature.txt', 'light\n');
  await x.work();
  await x.work({
    ...happy,
    build: resolves,
  });
  expect(x.seen.at(-1)?.context).toContain(
    'These files conflict with main: feature.txt',
  );
  const wt = join(x.stateDir, 'worktrees', '1');
  expect(readFileSync(join(wt, 'feature.txt'), 'utf8')).toBe(
    'dark and light\n',
  );
  expect(
    git(wt, 'rev-list', '--parents', '-1', 'HEAD').split(' '),
  ).toHaveLength(3);
  await x.work();
  expect(step(x)).toBe('proof');
});

test('a build that leaves conflict markers stops the item', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  mainMoves(x.repo, 'feature.txt', 'light\n');
  await x.work();
  const untouched = ok({
    pushbacks: [],
    summary: 'Did nothing.',
  });
  expect(
    (
      await x.work({
        ...happy,
        build: untouched,
      })
    )?.outcome,
  ).toBe('recorded');
  expect(step(x)).toBe('build');
  expect(stuck(x)).toContain('conflict markers left in feature.txt');
});

test('an origin that cannot be reached stops the item at gates', async () => {
  const x = world();
  await toBuild(x);
  await x.work();
  git(x.repo, 'remote', 'set-url', 'origin', join(x.repo, 'gone.git'));
  expect((await x.work())?.outcome).toBe('recorded');
  expect(step(x)).toBe('gates');
  expect(stuck(x)).toContain('gone.git');
});
