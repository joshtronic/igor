import { expect, test } from 'bun:test';
import { createItem, move, shelve } from '../item/index.ts';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { operatorInbox, waitingLine } from './index.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function create(projectId: number, ...outcomes: Outcome[]): number {
  const id = createItem(scratch.store(), projectId, `idea for ${projectId}`);
  for (const outcome of outcomes) {
    move(scratch.store(), w, id, outcome);
  }
  return id;
}

function site(): number {
  return scratch.store().addProject({
    name: 'site',
    path: '/repos/site',
  }).id;
}

function ids(filter?: { projects?: string[] }): number[] {
  return operatorInbox(scratch.store(), w, filter).map((i) => i.id);
}

test('the inbox holds items with the operator, across projects', () => {
  const other = site();
  const shaping = create(scratch.projectId());
  const approve = create(scratch.projectId(), 'success');
  const review = create(other, 'success', 'approve', 'success', 'success');
  move(scratch.store(), w, review, 'success');
  move(scratch.store(), w, review, 'success');
  expect(ids()).toEqual([
    approve,
    review,
  ]);
  expect(ids()).not.toContain(shaping);
});

test('stuck items come first, even when an agent has them', () => {
  const waiting = create(scratch.projectId(), 'success');
  const stuck = create(scratch.projectId(), 'success', 'approve', 'success');
  move(scratch.store(), w, stuck, 'fail');
  move(scratch.store(), w, stuck, 'success');
  move(scratch.store(), w, stuck, 'fail');
  expect(ids()).toEqual([
    stuck,
    waiting,
  ]);
});

test('a project filter keeps only those projects', () => {
  const other = site();
  create(scratch.projectId(), 'success');
  const mine = create(other, 'success');
  expect(
    ids({
      projects: [
        'site',
      ],
    }),
  ).toEqual([
    mine,
  ]);
  expect(
    ids({
      projects: [],
    }),
  ).toEqual([]);
});

test('done items are not in the inbox', () => {
  const id = create(scratch.projectId(), 'success', 'approve', 'success');
  for (const outcome of [
    'success',
    'success',
    'success',
    'approve',
  ] as const) {
    move(scratch.store(), w, id, outcome);
  }
  move(scratch.store(), w, id, 'success');
  expect(ids()).toEqual([]);
});

test('shelved items are not in the inbox', () => {
  const id = create(scratch.projectId(), 'success');
  shelve(scratch.store(), w, id, 'later');
  expect(ids()).toEqual([]);
});

test("the waiting line can be one project's alone", () => {
  const api = create(scratch.projectId(), 'success');
  const other = site();
  const there = create(other, 'success');
  expect(waitingLine(scratch.store(), w, other)).toBe(
    `waiting on you: #${there} at approve`,
  );
  expect(waitingLine(scratch.store(), w)).toContain(`#${api} at approve`);
});
