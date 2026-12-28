import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { builds, createWorld, registered, toBuild } from './world.ts';

function grouped(): {
  api: string;
  world: World;
} {
  const world = createWorld();
  const api = registered(world.store);
  world.store.joinGroup(api.projectId, 1);
  return {
    world,
    api: api.repo,
  };
}

test('a group build gets a worktree in each other repo', async () => {
  const { api, world } = grouped();
  await toBuild(world);
  await world.work({
    build: (req) => {
      const [dir = ''] = req.dirs ?? [];
      writeFileSync(join(dir, 'api.txt'), 'endpoint\n');
      return builds(req);
    },
  });
  const seen = world.seen.at(-1);
  const [dir = ''] = seen?.dirs ?? [];
  expect(seen?.context).toContain(`Other repos in this project`);
  expect(seen?.context).toContain(dir);
  expect(seen?.cut).toBeUndefined();
  expect(git(dir, 'log', '-1', '--format=%s')).toBe(
    'feat: add a dark mode toggle',
  );
  expect(git(api, 'branch', '--list', 'igor/1-*')).toContain('igor/1-add');
});

test('a sibling the build leaves alone gets no commit', async () => {
  const { world } = grouped();
  await toBuild(world);
  await world.work();
  const [dir = ''] = world.seen.at(-1)?.dirs ?? [];
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('start');
});
