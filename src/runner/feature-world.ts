import { createChild, move } from '../item/index.ts';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { workflow } from './world.ts';

export const feature = 'igor/1-add-a-dark-mode-feature';

export function atFeature(world: World): void {
  for (const outcome of [
    'success',
    'approve',
    'go',
    'sliced',
  ] as const) {
    move(world.store, workflow, world.itemId, outcome);
  }
  git(world.repo, 'push', '-q', 'origin', `main:refs/heads/${feature}`);
}

export function trimAt(world: World, step: string): number {
  return createChild(world.store, workflow, {
    step,
    base: feature,
    branch: 'igor/1-add-a-dark-mode-trim',
    merges: [],
    parent: world.itemId,
    slice: null,
    summary: 'Trim the feature.',
    title: 'refactor: trim the feature',
    trim: true,
  });
}
