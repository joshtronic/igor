import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState, move, start } from './index.ts';

const scratch = scratchStore();

function create(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Add a dark mode');
}

function go(id: number, outcome: Outcome): string {
  return move(scratch.store(), changeWorkflow, id, outcome).step;
}

const everyEdge: [
  Outcome,
  string,
][] = [
  [
    'success',
    'approve',
  ],
  [
    'pushback',
    'brainstorm',
  ],
  [
    'success',
    'approve',
  ],
  [
    'approve',
    'ready',
  ],
  [
    'go',
    'build',
  ],
  [
    'success',
    'gates',
  ],
  [
    'fail',
    'build',
  ],
  [
    'success',
    'gates',
  ],
  [
    'success',
    'proof',
  ],
  [
    'success',
    'grade',
  ],
  [
    'success',
    'pr',
  ],
  [
    'success',
    'review',
  ],
  [
    'pushback',
    'build',
  ],
  [
    'success',
    'gates',
  ],
  [
    'success',
    'proof',
  ],
  [
    'success',
    'grade',
  ],
  [
    'success',
    'pr',
  ],
  [
    'behind',
    'gates',
  ],
  [
    'success',
    'proof',
  ],
  [
    'success',
    'grade',
  ],
  [
    'success',
    'pr',
  ],
  [
    'success',
    'review',
  ],
  [
    'approve',
    'ship',
  ],
  [
    'fail',
    'review',
  ],
  [
    'approve',
    'ship',
  ],
  [
    'success',
    'done',
  ],
];

test('moving through every edge of change reaches done', () => {
  const id = create();
  for (const [outcome, to] of everyEdge) {
    expect(go(id, outcome)).toBe(to);
  }
});

test('a moved item is with the actor of its new step', () => {
  const id = create();
  go(id, 'success');
  expect(itemState(scratch.store(), changeWorkflow, id).with).toEqual({
    type: 'operator',
  });
});

test('a done item is with nobody, and cannot move', () => {
  const id = create();
  for (const [outcome] of everyEdge) {
    go(id, outcome);
  }
  expect(itemState(scratch.store(), changeWorkflow, id).with).toBeNull();
  expect(() => go(id, 'success')).toThrow(/^\[item\] item #1 is done$/);
});

test('an outcome with no edge is refused, and nothing is written', () => {
  const id = create();
  const before = scratch.store().events({
    itemId: id,
  }).length;
  expect(() => go(id, 'approve')).toThrow(
    /^\[item\] item #1 at brainstorm has no approve edge$/,
  );
  expect(
    scratch.store().events({
      itemId: id,
    }),
  ).toHaveLength(before);
});

test('the step survives reopening the store', () => {
  const id = create();
  go(id, 'success');
  go(id, 'approve');
  scratch.reopen();
  expect(itemState(scratch.store(), changeWorkflow, id).step).toBe('ready');
});

test('start takes a ready item to build', () => {
  const id = create();
  go(id, 'success');
  go(id, 'approve');
  expect(start(scratch.store(), changeWorkflow, id).step).toBe('build');
});

test('start approves an item at approve and builds it at once', () => {
  const id = create();
  go(id, 'success');
  expect(start(scratch.store(), changeWorkflow, id).step).toBe('build');
});

test('start refuses an item that is not waiting to start', () => {
  const id = create();
  expect(() => start(scratch.store(), changeWorkflow, id)).toThrow(
    /^\[item\] item #1 at brainstorm is not waiting to start$/,
  );
});

test('a malformed item.moved event throws', () => {
  const id = create();
  const data = {
    to: 7,
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'item.moved',
  });
  expect(() => itemState(scratch.store(), changeWorkflow, id)).toThrow(
    /item #1 has a malformed item.moved event/,
  );
});

test('a move that does not start where the item was throws', () => {
  const id = create();
  const data = {
    from: 'review',
    outcome: 'approve',
    to: 'ship',
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'item.moved',
  });
  expect(() => itemState(scratch.store(), changeWorkflow, id)).toThrow(
    /item #1 moved from review, but it was at brainstorm/,
  );
});
