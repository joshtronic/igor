import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { ItemState } from './index.ts';
import {
  baseOf,
  createChild,
  createItem,
  featureBranchOf,
  itemState,
  move,
} from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function parent(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Dark mode');
}

function child(
  of: number,
  slice: number,
  base: string,
  step = 'gates',
): number {
  return createChild(scratch.store(), workflow, {
    base,
    slice,
    step,
    branch: `igor/slice-${slice}`,
    merges: [],
    parent: of,
    summary: `Slice ${slice} of the dark mode.`,
    title: `Slice ${slice}`,
  });
}

function state(id: number): ItemState {
  return itemState(scratch.store(), workflow, id);
}

test('a child starts at the step it was created at', () => {
  const id = child(parent(), 1, 'igor/1-dark-mode-feature');
  expect(state(id).step).toBe('gates');
});

test('a child remembers its parent, slice, branch and base', () => {
  const parentId = parent();
  const id = child(parentId, 1, 'igor/1-dark-mode-feature');
  expect(state(id).family).toEqual({
    base: 'igor/1-dark-mode-feature',
    branch: 'igor/slice-1',
    merges: [],
    parent: parentId,
    slice: 1,
  });
  expect(state(parentId).family).toBeNull();
});

test("slice 2's base is slice 1's branch until slice 1 is done", () => {
  const parentId = parent();
  const one = child(parentId, 1, featureBranchOf(state(parentId)), 'ship');
  const two = child(parentId, 2, 'igor/slice-1');
  expect(baseOf(scratch.store(), workflow, state(two), 'main')).toBe(
    'igor/slice-1',
  );
  move(scratch.store(), workflow, one, 'success');
  expect(baseOf(scratch.store(), workflow, state(two), 'main')).toBe(
    'igor/1-dark-mode-feature',
  );
});

test('an item with no parent is based on the default branch', () => {
  expect(baseOf(scratch.store(), workflow, state(parent()), 'main')).toBe(
    'main',
  );
});

test('a child created at a step the workflow lacks is refused', () => {
  expect(() => child(parent(), 1, 'x', 'nowhere')).toThrow(
    'has a malformed item.created event',
  );
});
