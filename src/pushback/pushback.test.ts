import { expect, test } from 'bun:test';
import { itemState, move } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { pushBack, resolveFromBuild } from './index.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function at(...outcomes: Outcome[]): number {
  return itemAt(scratch, w, outcomes);
}

const toReview: Outcome[] = [
  'success',
  'approve',
  'success',
  'success',
  'success',
];

function state(id: number): ReturnType<typeof itemState> {
  return itemState(scratch.store(), w, id);
}

test('a pushback at approve sends the item back to shape', () => {
  const id = at('success');
  const pushback = pushBack(scratch.store(), w, id, 'Too big; split it');
  expect(state(id).step).toBe('shape');
  expect(state(id).openPushbacks).toEqual([
    {
      id: pushback,
      note: 'Too big; split it',
      step: 'approve',
    },
  ]);
});

test('a pushback at review sends the item back to build', () => {
  const id = at(...toReview);
  pushBack(scratch.store(), w, id, 'Missing a test');
  expect(state(id).step).toBe('build');
  expect(state(id).openPushbacks).toHaveLength(1);
});

test('pushing back is only for steps that wait on you', () => {
  const id = at();
  expect(() => pushBack(scratch.store(), w, id, 'no')).toThrow(
    'is not waiting on you',
  );
  expect(state(id).openPushbacks).toEqual([]);
});

test('a pushback needs a note', () => {
  const id = at('success');
  expect(() => pushBack(scratch.store(), w, id, '  ')).toThrow('needs a note');
  expect(state(id).step).toBe('approve');
});

test('each pushback gets its own id across items', () => {
  const a = at('success');
  const b = at('success');
  const first = pushBack(scratch.store(), w, a, 'one');
  expect(pushBack(scratch.store(), w, b, 'two')).toBe(first + 1);
});

function resolution(id: number): {
  id: number;
  name: string;
  reason: string;
  resolution: string;
} {
  return {
    id,
    name: 'checks/no-todo.ts',
    reason: 'a TODO slipped through',
    resolution: 'check',
  };
}

test('a build closes only the open pushbacks it lists, on its item', () => {
  const id = at(...toReview);
  const other = at(...toReview);
  const kept = pushBack(scratch.store(), w, id, 'keep me open');
  move(scratch.store(), w, id, 'success');
  move(scratch.store(), w, id, 'success');
  move(scratch.store(), w, id, 'success');
  const closed = pushBack(scratch.store(), w, id, 'close me');
  const elsewhere = pushBack(scratch.store(), w, other, 'not this item');
  resolveFromBuild(scratch.store(), id, {
    pushbacks: [
      resolution(closed),
      resolution(elsewhere),
      resolution(999),
    ],
  });
  expect(state(id).openPushbacks.map((p) => p.id)).toEqual([
    kept,
  ]);
  expect(state(other).openPushbacks.map((p) => p.id)).toEqual([
    elsewhere,
  ]);
});

test('a 300KB note comes back whole', () => {
  const id = at('success');
  const note = 'n'.repeat(300 * 1024);
  pushBack(scratch.store(), w, id, note);
  expect(state(id).openPushbacks[0]?.note).toBe(note);
});
