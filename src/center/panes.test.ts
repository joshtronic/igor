import { expect, test } from 'bun:test';
import { itemState, move, shelve } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';
import type { Pane } from './view.ts';
import { inPane } from './view.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(...outcomes: Outcome[]): number {
  return itemAt(scratch, workflow, outcomes);
}

function createSource(): ReturnType<typeof storeSource> {
  return storeSource(scratch.store(), workflow);
}

function cards(): ReturnType<ReturnType<typeof storeSource>['view']>['cards'] {
  return createSource().view().cards;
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
  const id = create(
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
  );
  started(id, 'pr');
  expect(cards()[0]).toMatchObject({
    note: 'Igor is opening the PR',
    status: 'working',
  });
  const idle = storeSource(scratch.store(), workflow, {
    isWorkerUp: () => false,
  });
  expect(idle.view().cards[0]?.status).toBe('queued');
  move(scratch.store(), workflow, id, 'success');
  expect(cards()[0]?.status).toBe('waiting');
});

test('the view carries the week in its strip', () => {
  expect(createSource().view().stats).toStartWith('this week: shipped 0');
});

test('the view moves to the pane of the selected item', () => {
  create('success');
  const id = create('success', 'approve', 'go');
  started(id, 'build');
  const source = storeSource(scratch.store(), workflow, {
    selection: {
      get: () => id,
      set: () => undefined,
    },
  });
  expect(source.reload(source.view())).toMatchObject({
    cursor: 0,
    pane: 'working',
  });
});

test('an emptied pane moves to a pane with cards on its board', () => {
  create('success', 'approve');
  const source = createSource();
  const working = {
    ...source.view(),
    pane: 'working' as const,
  };
  expect(source.reload(working).pane).toBe('backlog');
  const finished = {
    ...working,
    pane: 'finished' as const,
  };
  expect(source.reload(finished).pane).toBe('finished');
});

test('an abandoned item is finished, with its reason as the note', () => {
  const id = create('success');
  scratch.store().append({
    data: {
      deleteBranch: false,
      onOrigin: true,
      reason: 'not now',
    },
    itemId: id,
    type: 'item.abandoned',
  });
  const source = createSource();
  expect(cards().find((c) => c.id === id)).toMatchObject({
    note: 'abandoned: not now',
    restoresAt: 'approve',
    status: 'abandoned',
  });
  const done = {
    ...source.view(),
    pane: 'finished' as const,
  };
  expect(source.reload(done).cards.some((c) => c.id === id)).toBe(true);
});

test('abandoning goes through the command center it was given', () => {
  const id = create('success');
  const asked: unknown[] = [];
  const given = storeSource(scratch.store(), workflow, {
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
  expect(createSource().act(action)).toBe(
    'abandoning works only in the real command center',
  );
});

test('a shelved item leaves the overview, with its reason as the note', () => {
  const queued = create('success', 'approve', 'go');
  const id = create('success');
  shelve(scratch.store(), workflow, id, 'after the launch');
  const source = createSource();
  const view = source.reload({
    ...source.view(),
    pane: 'shelved' as const,
  });
  function notes(pane: Pane): [
    number,
    string,
  ][] {
    return inPane(view, pane).map((c) => [
      c.id,
      c.note,
    ]);
  }
  expect(view.pane).toBe('shelved');
  expect(notes('shelved')).toEqual([
    [
      id,
      'shelved: after the launch',
    ],
  ]);
  expect(notes('working')).toEqual([
    [
      queued,
      'waiting its turn',
    ],
  ]);
});

test('shelve and resume act on the store, restore on what it was given', () => {
  const id = create('success');
  const source = createSource();
  expect(
    source.act({
      itemId: id,
      kind: 'shelve',
      text: 'later',
    }),
  ).toBe(`#${id} shelved`);
  expect(
    source.act({
      itemId: id,
      kind: 'resume',
    }),
  ).toBe(`#${id} resumed at approve`);
  expect(itemState(scratch.store(), workflow, id).shelved).toBeNull();
  const restore = {
    itemId: id,
    kind: 'restore' as const,
  };
  expect(source.act(restore)).toBe(
    'restoring works only in the real command center',
  );
  const given = storeSource(scratch.store(), workflow, {
    restore: (itemId): string => `#${itemId} restored`,
  });
  expect(given.act(restore)).toBe(`#${id} restored`);
});
