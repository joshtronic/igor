import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow, loadWorkflow } from '../workflow/index.ts';
import { createItem, itemState, move } from './index.ts';

const scratch = scratchStore();

const workflow = loadWorkflow({
  ...changeWorkflow,
  steps: changeWorkflow.steps.map((step) =>
    step.name === 'build'
      ? {
          ...step,
          formerly: [
            'code',
          ],
        }
      : step,
  ),
});

function append(itemId: number, type: string, data: unknown): void {
  scratch.store().append({
    data,
    itemId,
    type,
  });
}

test('events naming a step by its former name still replay', () => {
  const id = createItem(scratch.store(), scratch.projectId(), 'A dark mode');
  move(scratch.store(), workflow, id, 'success');
  append(id, 'item.moved', {
    from: 'approve',
    outcome: 'approve',
    to: 'code',
  });
  append(id, 'run.recorded', {
    result: {
      ok: false,
      reason: 'timed out after 20m',
    },
    step: 'code',
  });
  expect(itemState(scratch.store(), workflow, id).stuck).toBe(
    'build run failed: timed out after 20m',
  );
  append(id, 'item.moved', {
    from: 'code',
    outcome: 'success',
    to: 'gates',
  });
  expect(itemState(scratch.store(), workflow, id).step).toBe('gates');
});
