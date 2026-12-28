import { expect, test } from 'bun:test';
import { createItem, move, shelve } from '../item/index.ts';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { operatorInbox, waitingLine } from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(projectId: number, ...outcomes: Outcome[]): number {
  const id = createItem(scratch.store(), projectId, `idea for ${projectId}`);
  for (const outcome of outcomes) {
    move(scratch.store(), workflow, id, outcome);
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
  return operatorInbox(scratch.store(), workflow, filter).map((i) => i.id);
}

test('the inbox holds items with the operator, across projects', () => {
  const other = site();
  const brainstorm = create(scratch.projectId());
  const building = create(scratch.projectId(), 'success', 'approve', 'go');
  const review = create(
    other,
    'success',
    'approve',
    'go',
    'success',
    'success',
  );
  for (let i = 0; i < 3; i += 1) {
    move(scratch.store(), workflow, review, 'success');
  }
  expect(ids()).toEqual([
    brainstorm,
    review,
  ]);
  expect(ids()).not.toContain(building);
});

test('stuck items come first, even when an agent has them', () => {
  const waiting = create(scratch.projectId(), 'success');
  const stuck = create(
    scratch.projectId(),
    'success',
    'approve',
    'go',
    'success',
  );
  move(scratch.store(), workflow, stuck, 'fail');
  move(scratch.store(), workflow, stuck, 'success');
  move(scratch.store(), workflow, stuck, 'fail');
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
  const id = create(scratch.projectId(), 'success', 'approve', 'go', 'success');
  for (const outcome of [
    'success',
    'success',
    'success',
    'success',
    'approve',
  ] as const) {
    move(scratch.store(), workflow, id, outcome);
  }
  move(scratch.store(), workflow, id, 'success');
  expect(ids()).toEqual([]);
});

test('approved items waiting to start are not in the inbox', () => {
  create(scratch.projectId(), 'success', 'approve');
  expect(ids()).toEqual([]);
});

test('shelved items are not in the inbox', () => {
  const id = create(scratch.projectId(), 'success');
  shelve(scratch.store(), workflow, id, 'later');
  expect(ids()).toEqual([]);
});

test("the waiting line can be one project's alone", () => {
  const api = create(scratch.projectId(), 'success');
  const other = site();
  const there = create(other, 'success');
  expect(waitingLine(scratch.store(), workflow, other)).toBe(
    `waiting on you: #${there} at approve`,
  );
  expect(waitingLine(scratch.store(), workflow)).toContain(
    `#${api} at approve`,
  );
});
