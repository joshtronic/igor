import { expect, test } from 'bun:test';
import { createItem, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { weekLine } from './week.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 1_000);
}

function shipped(s: Store): void {
  const id = createItem(s, scratch.projectId(), 'Dark mode');
  for (const outcome of [
    'success',
    'approve',
    'success',
    'success',
    'success',
    'success',
    'approve',
    'success',
  ] as const) {
    move(s, w, id, outcome);
  }
}

test('the week line counts shipped, pushbacks, retries and stuck', () => {
  const s = scratch.store();
  shipped(s);
  const id = createItem(s, scratch.projectId(), 'Light mode');
  move(s, w, id, 'success');
  pushBack(s, w, id, 'too dark');
  expect(weekLine(s, w, now())).toBe(
    'this week: shipped 1 · pushbacks 1 · retried 0 · stuck 0',
  );
});

test('events older than a week are not counted', () => {
  const s = scratch.store();
  shipped(s);
  const later = new Date(Date.now() + 8 * 24 * 3_600 * 1_000);
  expect(weekLine(s, w, later)).toBe(
    'this week: shipped 0 · pushbacks 0 · retried 0 · stuck 0',
  );
});
