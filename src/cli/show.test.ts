import { expect, test } from 'bun:test';
import { createChild } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { showItem } from './show.ts';

const scratch = scratchStore();

const w = changeWorkflow;

test("show lists a parent's slices and names a child's parent", () => {
  const parent = itemAt(scratch, w, []);
  const one = createChild(scratch.store(), w, {
    parent,
    base: 'igor/1-dark-mode-feature',
    branch: 'igor/1-dark-mode-1',
    merges: [],
    slice: 1,
    step: 'review',
    summary: 'A part.',
    title: 'feat: part 1',
  });
  expect(showItem(scratch.store(), w, parent)).toContain(
    `slice 1 #${one} feat: part 1 · at review`,
  );
  expect(showItem(scratch.store(), w, one)).toContain(`slice 1 of #${parent}`);
});
