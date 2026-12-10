import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import {
  abandon,
  createItem,
  isHeld,
  itemState,
  move,
  setAfter,
} from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Dark mode');
}

function after(id: number, other: number): void {
  setAfter(scratch.store(), workflow, id, other);
}

function isHeldNow(id: number): boolean {
  return isHeld(
    scratch.store(),
    workflow,
    itemState(scratch.store(), workflow, id),
  );
}

test('an item after another is held until that one is done', () => {
  const first = create();
  const second = create();
  after(second, first);
  expect(itemState(scratch.store(), workflow, second).after).toBe(first);
  expect(isHeldNow(second)).toBe(true);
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
    move(scratch.store(), workflow, first, outcome);
  }
  expect(itemState(scratch.store(), workflow, first).step).toBe('done');
  expect(isHeldNow(second)).toBe(false);
});

test('an item after an abandoned one stays held', () => {
  const first = create();
  const second = create();
  after(second, first);
  abandon(scratch.store(), first, {
    deleteBranch: false,
    isOnOrigin: false,
    reason: 'not now',
  });
  expect(isHeldNow(second)).toBe(true);
});

test('an item with no after is never held', () => {
  expect(isHeldNow(create())).toBe(false);
});

test('an item cannot come after itself or make a loop', () => {
  const first = create();
  const second = create();
  const third = create();
  expect(() => after(first, first)).toThrow(
    `item #${first} can't come after itself`,
  );
  after(second, first);
  after(third, second);
  expect(() => after(first, third)).toThrow(
    `#${first} after #${third} would make a loop`,
  );
});

test('an item cannot come after one in another project', () => {
  const store = scratch.store();
  const other = store.addProject({
    name: 'site',
    path: '/elsewhere',
  });
  const there = createItem(store, other.id, 'Footer');
  expect(() => after(create(), there)).toThrow(
    `item #${there} is in another project`,
  );
});

test('a finished item takes no after', () => {
  const first = create();
  const done = create();
  abandon(scratch.store(), done, {
    deleteBranch: false,
    isOnOrigin: false,
    reason: 'not now',
  });
  expect(() => after(done, first)).toThrow(`item #${done} is abandoned`);
});
