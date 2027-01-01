import { expect, test } from 'bun:test';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

test('stale approval actions cannot authorize a merge', () => {
  const itemId = itemAt(scratch, changeWorkflow, [
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
    'success',
  ]);
  const source = storeSource(scratch.store(), changeWorkflow, {
    now: () => new Date(),
  });
  expect(
    source.act({
      itemId,
      kind: 'approve',
    }),
  ).toContain('not waiting');
  expect(
    source.act({
      itemId,
      kind: 'merge',
    }),
  ).toContain('now at ship');
  expect(
    source.act({
      itemId,
      kind: 'merge',
    }),
  ).toContain('not waiting');
});
