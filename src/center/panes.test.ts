import { expect, test } from 'bun:test';
import { move } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function create(...outcomes: Outcome[]): number {
  return itemAt(scratch, w, outcomes);
}

function source(): ReturnType<typeof storeSource> {
  return storeSource(scratch.store(), w);
}

function cards(): ReturnType<ReturnType<typeof storeSource>['view']>['cards'] {
  return source().view().cards;
}

function started(id: number, step: string): void {
  scratch.store().append({
    data: {
      step,
    },
    itemId: id,
    type: 'run.started',
  });
}

test('the item the worker started is working, while the worker runs', () => {
  const id = create('success', 'approve', 'success', 'success', 'success');
  started(id, 'pr');
  expect(cards()[0]).toMatchObject({
    note: 'Igor is opening the PR',
    status: 'working',
  });
  const idle = storeSource(scratch.store(), w, {
    isWorkerUp: () => false,
  });
  expect(idle.view().cards[0]?.status).toBe('queued');
  move(scratch.store(), w, id, 'success');
  expect(cards()[0]?.status).toBe('waiting');
});

test('the view carries the week in its strip', () => {
  expect(source().view().stats).toStartWith('this week: shipped 0');
});

test('the view moves to the pane of the selected item', () => {
  create('success');
  const id = create();
  started(id, 'shape');
  const s = storeSource(scratch.store(), w, {
    selection: {
      get: () => id,
      set: () => undefined,
    },
  });
  expect(s.reload(s.view())).toMatchObject({
    cursor: 0,
    pane: 'working',
  });
});

test('a view whose pane empties moves to the first pane with cards', () => {
  create();
  const s = source();
  const finished = {
    ...s.view(),
    pane: 'finished' as const,
  };
  expect(s.reload(finished).pane).toBe('backlog');
});

test('an abandoned item is finished, with its reason as the note', () => {
  const id = create('success');
  scratch.store().append({
    data: {
      deleteBranch: false,
      reason: 'not now',
    },
    itemId: id,
    type: 'item.abandoned',
  });
  const s = source();
  expect(cards().find((c) => c.id === id)).toMatchObject({
    note: 'abandoned: not now',
    status: 'abandoned',
  });
  const done = {
    ...s.view(),
    pane: 'finished' as const,
  };
  expect(s.reload(done).cards.some((c) => c.id === id)).toBe(true);
});

test('abandoning goes through the command center it was given', () => {
  const id = create('success');
  const asked: unknown[] = [];
  const given = storeSource(scratch.store(), w, {
    abandon: (itemId, reason, deleteBranch): string => {
      asked.push([
        itemId,
        reason,
        deleteBranch,
      ]);
      return `#${itemId} abandoned`;
    },
  });
  const action = {
    deleteBranch: true,
    itemId: id,
    kind: 'abandon' as const,
    text: 'not now',
  };
  expect(given.act(action)).toBe(`#${id} abandoned`);
  expect(asked).toEqual([
    [
      id,
      'not now',
      true,
    ],
  ]);
  expect(source().act(action)).toBe(
    'abandoning works only in the real command center',
  );
});
