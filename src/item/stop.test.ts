import { expect, test } from 'bun:test';
import { pushBack } from '../pushback/index.ts';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import {
  abandon,
  createItem,
  itemState,
  move,
  restore,
  resume,
  retry,
  shelve,
} from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(...outcomes: Outcome[]): number {
  const id = createItem(scratch.store(), scratch.projectId(), 'Dark mode');
  for (const outcome of outcomes) {
    move(scratch.store(), workflow, id, outcome);
  }
  return id;
}

function state(id: number): ReturnType<typeof itemState> {
  return itemState(scratch.store(), workflow, id);
}

function shelf(id: number, reason = 'later'): void {
  shelve(scratch.store(), workflow, id, reason);
}

function abandoned(id: number, isOnOrigin: boolean): void {
  abandon(scratch.store(), id, {
    isOnOrigin,
    deleteBranch: !isOnOrigin,
    reason: 'not now',
  });
}

const atReview: Outcome[] = [
  'success',
  'approve',
  'go',
  'success',
  'success',
  'success',
  'success',
  'success',
];

test('a shelved item keeps its step and says why it is shelved', () => {
  const id = create('success');
  shelf(id, '  after the launch ');
  expect(state(id)).toMatchObject({
    shelved: 'after the launch',
    step: 'approve',
  });
});

test('shelving needs a reason, and only once', () => {
  const id = create();
  expect(() => shelf(id, ' ')).toThrow('shelving needs a reason');
  shelf(id);
  expect(() => shelf(id)).toThrow('item #1 is shelved');
});

test('a finished item cannot be shelved', () => {
  const id = create();
  abandoned(id, false);
  expect(() => shelf(id)).toThrow('item #1 is abandoned');
});

test('the operator cannot approve, push back or retry a shelved item', () => {
  const id = create(...atReview);
  shelf(id);
  expect(() => move(scratch.store(), workflow, id, 'approve')).toThrow(
    'item #1 is shelved',
  );
  expect(() => pushBack(scratch.store(), workflow, id, 'smaller')).toThrow(
    'item #1 is shelved',
  );
  expect(state(id).openPushbacks).toEqual([]);
  expect(() => retry(scratch.store(), workflow, id, 'again')).toThrow(
    'item #1 is shelved',
  );
});

test('the worker can still move a shelved item', () => {
  const id = create('success', 'approve', 'go');
  shelf(id);
  expect(move(scratch.store(), workflow, id, 'success').step).toBe('gates');
});

test('resuming brings the item back as it was, stuck included', () => {
  const id = create(
    'success',
    'approve',
    'go',
    'success',
    'fail',
    'success',
    'fail',
  );
  shelf(id);
  expect(state(id).stuck).toBe('gates failed twice in a row');
  const back = resume(scratch.store(), workflow, id);
  expect(back.shelved).toBeNull();
  expect(back.stuck).toBe('gates failed twice in a row');
  expect(() => resume(scratch.store(), workflow, id)).toThrow(
    'item #1 is not shelved',
  );
});

test('abandoning a shelved item takes it off the shelf', () => {
  const id = create();
  shelf(id);
  abandoned(id, false);
  expect(state(id)).toMatchObject({
    abandoned: 'not now',
    shelved: null,
  });
});

test('an abandoned item restores where it was if origin kept the work', () => {
  const kept = create(...atReview);
  abandoned(kept, true);
  expect(state(kept).restoresAt).toBe('review');
  const gone = create(...atReview);
  abandoned(gone, false);
  expect(state(gone).restoresAt).toBe('build');
  const early = create('success');
  abandoned(early, false);
  expect(state(early).restoresAt).toBe('approve');
  expect(state(create()).restoresAt).toBeNull();
});

test('restoring at another step starts that step afresh', () => {
  const id = create('success', 'approve', 'go', 'success');
  scratch.store().append({
    data: {
      result: {
        ok: false,
        reason: 'boom',
      },
      step: 'gates',
    },
    itemId: id,
    type: 'run.recorded',
  });
  abandoned(id, false);
  const back = restore(scratch.store(), workflow, id, 'build');
  expect(back).toMatchObject({
    abandoned: null,
    step: 'build',
    stuck: null,
  });
  expect(() => restore(scratch.store(), workflow, id, 'build')).toThrow(
    'item #1 is not abandoned',
  );
});

test('a restore to a step the workflow lacks is malformed', () => {
  const id = create();
  abandoned(id, false);
  scratch.store().append({
    data: {
      step: 'nowhere',
    },
    itemId: id,
    type: 'item.restored',
  });
  expect(() => state(id)).toThrow('malformed item.restored event');
});

test('a shelve without a reason is malformed', () => {
  const id = create();
  scratch.store().append({
    data: {},
    itemId: id,
    type: 'item.shelved',
  });
  expect(() => state(id)).toThrow('malformed item.shelved event');
});
