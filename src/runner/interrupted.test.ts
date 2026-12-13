import { expect, test } from 'bun:test';
import { IgorError } from '../errors/index.ts';
import type { World } from './world.ts';
import { createWorld, happy, started, stuck } from './world.ts';

function runEvents(world: World): string[] {
  return world.store
    .events({
      itemId: world.itemId,
    })
    .map((e) => e.type)
    .filter((t) => t.startsWith('run.'));
}

const dies = {
  ...happy,
  build: (): never => {
    throw new IgorError('runner', 'the worker died mid-run');
  },
};

test('a run cut off by a dead worker is noted and retried once', async () => {
  const world = createWorld();
  started(world);
  world.store.append({
    data: {
      step: 'build',
    },
    itemId: world.itemId,
    type: 'run.started',
  });
  expect((await world.work())?.outcome).toBe('success');
  expect(runEvents(world)).toEqual([
    'run.started',
    'run.interrupted',
    'run.started',
    'run.recorded',
  ]);
});

test('a crash-looping worker starts an item at most twice', async () => {
  const world = createWorld();
  started(world);
  for (let i = 0; i < 2; i += 1) {
    await expect(world.work(dies)).rejects.toThrow('died mid-run');
  }
  for (let i = 0; i < 3; i += 1) {
    expect(await world.work(dies)).toBeNull();
  }
  expect(world.seen).toHaveLength(2);
  expect(stuck(world)).toBe('build run interrupted twice');
  expect(runEvents(world)).toEqual([
    'run.started',
    'run.interrupted',
    'run.started',
    'run.interrupted',
  ]);
});
