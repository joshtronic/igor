import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState, move, retry } from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Add a dark mode');
}

function walk(id: number, ...outcomes: Outcome[]): void {
  for (const outcome of outcomes) {
    move(scratch.store(), workflow, id, outcome);
  }
}

function stuck(id: number): string | null {
  return itemState(scratch.store(), workflow, id).stuck;
}

function ran(id: number, step: string, result: unknown): void {
  const data = {
    result,
    step,
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'run.recorded',
  });
}

const toGates: Outcome[] = [
  'success',
  'approve',
  'success',
];

test('a new item is not stuck', () => {
  expect(stuck(create())).toBeNull();
});

test('one gate failure is not stuck; two in a row are', () => {
  const id = create();
  walk(id, ...toGates, 'fail');
  expect(stuck(id)).toBeNull();
  walk(id, 'success', 'fail');
  expect(stuck(id)).toBe('gates failed twice in a row');
});

test('a success between failures resets the count', () => {
  const id = create();
  walk(id, ...toGates, 'fail', 'success', 'success', 'success', 'success');
  walk(id, 'pushback', 'success', 'fail');
  expect(stuck(id)).toBeNull();
});

test('a run of the current step that ended in an error is stuck', () => {
  const id = create();
  ran(id, 'brainstorm', {
    ok: false,
    reason: 'timed out after 20m',
  });
  expect(stuck(id)).toBe('brainstorm run failed: timed out after 20m');
});

test('a failed run of an earlier step does not count', () => {
  const id = create();
  ran(id, 'brainstorm', {
    ok: false,
    reason: 'crashed',
  });
  walk(id, 'success');
  expect(stuck(id)).toBeNull();
});

test('a later good run clears a failed one', () => {
  const id = create();
  ran(id, 'brainstorm', {
    ok: false,
    reason: 'crashed',
  });
  ran(id, 'brainstorm', {
    ok: true,
  });
  expect(stuck(id)).toBeNull();
});

test('retry clears stuck and records why', () => {
  const id = create();
  walk(id, ...toGates, 'fail', 'success', 'fail');
  retry(scratch.store(), workflow, id, 'lint config was wrong; fixed');
  expect(stuck(id)).toBeNull();
  const last = scratch
    .store()
    .events({
      itemId: id,
    })
    .at(-1);
  expect(last).toMatchObject({
    data: {
      reason: 'lint config was wrong; fixed',
    },
    type: 'item.retried',
  });
});

test('retry refuses an item that is not stuck, and needs a reason', () => {
  const id = create();
  expect(() => retry(scratch.store(), workflow, id, 'why not')).toThrow(
    /^\[item\] item #1 is not stuck$/,
  );
  walk(id, ...toGates, 'fail', 'success', 'fail');
  expect(() => retry(scratch.store(), workflow, id, ' ')).toThrow(
    /^\[item\] a retry needs a reason$/,
  );
});

test('a malformed run.recorded event throws', () => {
  const id = create();
  ran(id, 'brainstorm', 'oops');
  expect(() => stuck(id)).toThrow('has a malformed run.recorded event');
});

test('a run that waits to retry does not make the item stuck', () => {
  const id = create();
  ran(id, 'brainstorm', {
    ok: false,
    reason: 'API Error: overloaded',
    waitUntil: '2026-12-04T07:00:00.000Z',
  });
  expect(stuck(id)).toBeNull();
});

test('events naming a step by its former name still replay', () => {
  const id = create();
  ran(id, 'shape', {
    ok: false,
    reason: 'timed out after 20m',
  });
  expect(stuck(id)).toBe('brainstorm run failed: timed out after 20m');
  scratch.store().append({
    data: {
      from: 'shape',
      outcome: 'success',
      to: 'approve',
    },
    itemId: id,
    type: 'item.moved',
  });
  expect(itemState(scratch.store(), workflow, id).step).toBe('approve');
});
