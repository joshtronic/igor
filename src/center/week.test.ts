import { expect, test } from 'bun:test';
import { createItem, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { weekLine } from './week.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 1_000);
}

function shipped(store: Store): void {
  const id = createItem(store, scratch.projectId(), 'Dark mode');
  for (const outcome of [
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
    'success',
    'approve',
    'success',
  ] as const) {
    move(store, workflow, id, outcome);
  }
}

test('the week line counts shipped, pushbacks, retries and stuck', () => {
  const store = scratch.store();
  shipped(store);
  const id = createItem(store, scratch.projectId(), 'Light mode');
  move(store, workflow, id, 'success');
  pushBack(store, workflow, id, 'too dark');
  expect(weekLine(store, workflow, now())).toBe(
    'this week: shipped 1 · pushbacks 1 · retried 0 · stuck 0',
  );
});

test('events older than a week are not counted', () => {
  const store = scratch.store();
  shipped(store);
  const later = new Date(Date.now() + 8 * 24 * 3_600 * 1_000);
  expect(weekLine(store, workflow, later)).toBe(
    'this week: shipped 0 · pushbacks 0 · retried 0 · stuck 0',
  );
});
