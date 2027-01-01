import { expect, test } from 'bun:test';
import { cardOf } from '../center/index.ts';
import { createChild, move } from '../item/index.ts';
import { reviewStartedAt } from '../review/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { showItem } from './show.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function reviewItem(): number {
  const id = itemAt(scratch, workflow, [
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
  ]);
  scratch.store().append({
    data: {
      artifact: {
        number: 42,
        url: 'https://github.com/a/b/pull/42',
      },
      step: 'pr',
    },
    itemId: id,
    type: 'artifact.settled',
  });
  move(scratch.store(), workflow, id, 'success');
  return id;
}

function checkReview(id: number): void {
  scratch.store().append({
    data: {},
    itemId: id,
    type: 'review.checked',
  });
}

test("show lists a parent's slices and names a child's parent", () => {
  const parent = itemAt(scratch, workflow, []);
  const one = createChild(scratch.store(), workflow, {
    parent,
    base: 'igor/1-dark-mode-feature',
    branch: 'igor/1-dark-mode-1',
    merges: [],
    slice: 1,
    step: 'review',
    summary: 'A part.',
    title: 'feat: part 1',
  });
  expect(showItem(scratch.store(), workflow, parent)).toContain(
    `slice 1 #${one} feat: part 1 · at review`,
  );
  expect(showItem(scratch.store(), workflow, one)).toContain(
    `slice 1 of #${parent}`,
  );
});

test('show includes the PR link and review wait status', () => {
  const id = reviewItem();
  const reviewAt = reviewStartedAt(scratch.store(), id);
  checkReview(id);
  const shown = showItem(scratch.store(), workflow, id);
  expect(shown).toContain('GitHub PR: https://github.com/a/b/pull/42');
  expect(shown).toContain('GitHub review: waiting for review');
  expect(shown).toContain('Waiting: ');
  expect(
    cardOf(scratch.store(), workflow, id, new Date()).at === reviewAt,
  ).toBe(true);
});
