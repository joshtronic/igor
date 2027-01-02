import { expect, test } from 'bun:test';
import { move } from '../item/index.ts';
import { reviewDecision } from '../review/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { cardOf } from './card.ts';

const scratch = scratchStore();

test('review age survives polling and old decisions expire', async () => {
  const store = scratch.store();
  const itemId = itemAt(scratch, changeWorkflow, [
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
  ]);
  store.append({
    itemId,
    data: {
      decision: 'CHANGES_REQUESTED',
    },
    type: 'review.decision',
  });
  move(store, changeWorkflow, itemId, 'success');
  const before = cardOf(store, changeWorkflow, itemId, new Date());
  await Bun.sleep(10);
  store.append({
    itemId,
    data: {},
    type: 'review.checked',
  });
  const after = cardOf(store, changeWorkflow, itemId, new Date());
  expect(after.at).toBe(before.at);
  expect(reviewDecision(store, itemId)).toBeUndefined();
});
