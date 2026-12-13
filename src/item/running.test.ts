import { expect, test } from 'bun:test';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { headlessStep } from './running.ts';

const scratch = scratchStore();

function started(itemId: number, step: string): void {
  scratch.store().append({
    itemId,
    data: {
      step,
    },
    type: 'run.started',
  });
}

test('an item is headless while Igor runs its own step', () => {
  const id = itemAt(scratch, changeWorkflow, [
    'success',
    'approve',
    'go',
  ]);
  expect(headlessStep(scratch.store(), changeWorkflow, id)).toBeUndefined();
  started(id, 'build');
  expect(headlessStep(scratch.store(), changeWorkflow, id)).toBe('build');
});

test('a run of a deterministic step is not headless', () => {
  const id = itemAt(scratch, changeWorkflow, [
    'success',
    'approve',
    'go',
    'success',
  ]);
  started(id, 'gates');
  expect(headlessStep(scratch.store(), changeWorkflow, id)).toBeUndefined();
});
