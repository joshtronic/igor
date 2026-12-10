import { expect, test } from 'bun:test';
import { createChild } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function child(parent: number, slice: number | null): number {
  return createChild(scratch.store(), workflow, {
    parent,
    slice,
    base: 'igor/1-dark-mode-feature',
    branch: `igor/1-dark-mode-${slice ?? 'sync-1'}`,
    merges: [],
    step: 'review',
    summary: 'A part.',
    title: slice === null ? 'chore: merge main' : `feat: part ${slice}`,
  });
}

test("a child's card names its parent and its slice", () => {
  const parent = itemAt(scratch, workflow, []);
  const one = child(parent, 1);
  const sync = child(parent, null);
  const cards = storeSource(scratch.store(), workflow).view().cards;
  function titleOf(id: number): string | undefined {
    return cards.find((c) => c.id === id)?.title;
  }
  expect(titleOf(one)).toBe(`#${parent} slice 1: feat: part 1`);
  expect(titleOf(sync)).toBe(`#${parent} sync: chore: merge main`);
  expect(titleOf(parent)).toBe('Dark mode');
});
