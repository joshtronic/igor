import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunResult } from '../engine/index.ts';
import { itemState, move } from '../item/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Script, World } from './world.ts';
import { builds, createWorld, registered, toBuild, toReview } from './world.ts';

export function grouped(): {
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

export function writesApi(file: string, text: string): Script {
  return {
    build: (req): RunResult => {
      const [dir = ''] = req.dirs ?? [];
      writeFileSync(join(dir, file), text);
      return builds(req);
    },
  };
}

export async function approvedAcross(): Promise<{
  api: string;
  part: string;
  world: World;
}> {
  const { api, world } = grouped();
  await toReview(world, writesApi('api.txt', 'endpoint\n'));
  const [part = ''] = world.seen.at(-1)?.dirs ?? [];
  move(world.store, changeWorkflow, world.itemId, 'approve');
  return {
    api,
    part,
    world,
  };
}

export async function builtAcross(): Promise<{
  api: string;
  part: string;
  world: World;
}> {
  const { api, world } = grouped();
  await toBuild(world);
  await world.work(writesApi('api.txt', 'endpoint\n'));
  const [part = ''] = world.seen.at(-1)?.dirs ?? [];
  return {
    api,
    part,
    world,
  };
}

export function bouncedTo(world: World): {
  step: string;
  reason?: string;
} {
  const item = itemState(world.store, changeWorkflow, world.itemId);
  return {
    reason: item.bounced?.reason,
    step: item.step,
  };
}
