import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState, move, settle } from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Add a dark mode');
}

function state(id: number): ReturnType<typeof itemState> {
  return itemState(scratch.store(), workflow, id);
}

function walk(id: number, ...outcomes: Outcome[]): void {
  for (const outcome of outcomes) {
    move(scratch.store(), workflow, id, outcome);
  }
}

function toReview(id: number): void {
  walk(
    id,
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
  );
}

function open(id: number, pushbackId: number, note: string): void {
  const data = {
    note,
    pushbackId,
    step: 'review',
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'pushback.opened',
  });
}

function resolve(id: number, pushbackId: number): void {
  const data = {
    pushbackId,
    resolution: {
      kind: 'check',
    },
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'pushback.resolved',
  });
}

test('a new item has no artifacts and no open pushbacks', () => {
  expect(state(create())).toMatchObject({
    artifacts: {},
    openPushbacks: [],
  });
});

test('settle stores the step’s artifact under its name', () => {
  const id = create();
  settle(scratch.store(), workflow, id, {
    goal: 'dark mode',
  });
  expect(state(id).artifacts).toEqual({
    spec: {
      goal: 'dark mode',
    },
  });
});

test('settling again keeps the latest artifact', () => {
  const id = create();
  settle(scratch.store(), workflow, id, 'first');
  settle(scratch.store(), workflow, id, 'second');
  expect(state(id).artifacts).toEqual({
    spec: 'second',
  });
});

test('settle refuses a step that makes no artifact, writing nothing', () => {
  const id = create();
  walk(id, 'success');
  const before = scratch.store().events({
    itemId: id,
  }).length;
  expect(() => settle(scratch.store(), workflow, id, 'x')).toThrow(
    /^\[item\] step approve makes no artifact$/,
  );
  expect(
    scratch.store().events({
      itemId: id,
    }),
  ).toHaveLength(before);
});

test('open pushbacks show until they are resolved', () => {
  const id = create();
  open(id, 1, 'too big');
  open(id, 2, 'no tests');
  resolve(id, 1);
  expect(state(id).openPushbacks).toEqual([
    {
      id: 2,
      note: 'no tests',
      step: 'review',
    },
  ]);
});

test('approve at review is refused while a pushback is open', () => {
  const id = create();
  toReview(id);
  open(id, 1, 'too big');
  expect(() => walk(id, 'approve')).toThrow(
    /^\[item\] item #1 has open pushbacks: #1$/,
  );
  resolve(id, 1);
  walk(id, 'approve');
  expect(state(id).step).toBe('ship');
});

test('resolving a pushback that is not open throws', () => {
  const id = create();
  resolve(id, 5);
  expect(() => state(id)).toThrow(/item #1 resolves pushback #5, not open/);
});

test('malformed artifact and pushback events throw', () => {
  for (const type of [
    'artifact.settled',
    'pushback.opened',
    'pushback.resolved',
  ]) {
    const id = create();
    scratch.store().append({
      type,
      data: {
        step: 1,
      },
      itemId: id,
    });
    expect(() => state(id)).toThrow(`has a malformed ${type} event`);
  }
});
