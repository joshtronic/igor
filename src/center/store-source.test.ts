import { expect, test } from 'bun:test';
import { itemState, move } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 3 * 3_600 * 1_000);
}

function create(...outcomes: Outcome[]): number {
  return itemAt(scratch, w, outcomes);
}

function source(): ReturnType<typeof storeSource> {
  return storeSource(scratch.store(), w, {
    now,
  });
}

function cards(): ReturnType<ReturnType<typeof storeSource>['view']>['cards'] {
  return source().view().cards;
}

test('each item becomes a card with its project, step and title', () => {
  const id = create('success');
  expect(cards()).toEqual([
    expect.objectContaining({
      id,
      note: 'Spec ready to approve',
      project: 'igor',
      since: '3h',
      status: 'waiting',
      step: 'approve',
      steps: w.steps.map((s) => s.name),
      title: 'Dark mode',
    }),
  ]);
});

test('status follows who has the item, done and stuck', () => {
  create();
  create('success', 'approve', 'success', 'fail', 'success', 'fail');
  create('success', 'approve', 'success', 'success', 'success');
  create(
    'success',
    'approve',
    'success',
    'success',
    'success',
    'success',
    'approve',
  );
  const all = cards().map((c) => [
    c.status,
    c.note,
  ]);
  expect(all).toEqual([
    [
      'queued',
      'waiting its turn',
    ],
    [
      'stuck',
      'gates failed twice in a row',
    ],
    [
      'queued',
      'waiting its turn',
    ],
    [
      'queued',
      'waiting its turn',
    ],
  ]);
});

test('without a spec the tier is unknown', () => {
  create();
  expect(cards()[0]?.tier).toBe('?');
});

test('a approves and says where the item went', () => {
  const id = create('success');
  const said = source().act({
    itemId: id,
    kind: 'approve',
  });
  expect(said).toBe(`#${id} approved; now at build`);
  expect(itemState(scratch.store(), w, id).step).toBe('build');
});

test('r retries a stuck item', () => {
  const id = create('success', 'approve', 'success', 'fail', 'success', 'fail');
  const said = source().act({
    itemId: id,
    kind: 'retry',
    text: 'fixed lint',
  });
  expect(said).toBe(`#${id} retried`);
  expect(itemState(scratch.store(), w, id).stuck).toBeNull();
});

test('a refused action comes back as the message', () => {
  const id = create();
  const said = source().act({
    itemId: id,
    kind: 'retry',
    text: 'x',
  });
  expect(said).toBe(`item #${id} is not stuck`);
});

test('p pushes back and says where the item went', () => {
  const id = create('success');
  expect(
    source().act({
      itemId: id,
      kind: 'push',
      text: 'Too big; split it',
    }),
  ).toBe(`#${id} pushed back to shape`);
  expect(cards()[0]?.step).toBe('shape');
});

test('a refused push back comes back as the message', () => {
  const id = create();
  expect(
    source().act({
      itemId: id,
      kind: 'push',
      text: 'no',
    }),
  ).toBe(`item #${id} at shape is not waiting on you`);
});

test('opening a session needs the real command center, and says so', () => {
  expect(
    source().act({
      itemId: create(),
      kind: 'open',
    }),
  ).toBe('sessions open only in the real command center');
});

test('the view keeps the operator’s place when it reloads', () => {
  create('success');
  const s = source();
  const moved = {
    ...s.view(),
    cursor: 0,
    filter: 'ig',
    pane: 'needs' as const,
  };
  expect(s.reload(moved)).toMatchObject({
    filter: 'ig',
    pane: 'needs',
  });
});

test('ages read as now, minutes, hours and days', () => {
  create();
  function at(ms: number): string | undefined {
    function later(): Date {
      return new Date(Date.now() + ms);
    }
    return storeSource(scratch.store(), w, {
      now: later,
    }).view().cards[0]?.since;
  }
  expect(at(0)).toBe('now');
  expect(storeSource(scratch.store(), w).view().cards[0]?.since).toBe('now');
  expect(at(5 * 60_000)).toBe('5m');
  expect(at(2 * 86_400_000)).toBe('2d');
});

test('a done item reads as done', () => {
  create(
    'success',
    'approve',
    'success',
    'success',
    'success',
    'success',
    'approve',
    'success',
  );
  expect(cards()[0]).toMatchObject({
    note: 'Done',
    status: 'done',
  });
  expect(
    source().act({
      kind: 'quit',
    }),
  ).toBe('');
});

test('an item sent back by a failure says why, in one line', () => {
  const id = create('success', 'approve', 'success', 'success', 'success');
  move(scratch.store(), w, id, 'success');
  move(scratch.store(), w, id, 'approve');
  scratch.store().append({
    data: {
      result: {
        ok: true,
        outcome: 'fail',
        reason: 'Auto-merging a.ts\nAutomatic merge failed\n',
      },
      step: 'ship',
    },
    itemId: id,
    type: 'run.recorded',
  });
  move(scratch.store(), w, id, 'fail');
  expect(cards().find((c) => c.id === id)?.note).toBe(
    'ship failed: Automatic merge failed',
  );
});

test('a run waiting with a note is checking, with that note', () => {
  const id = create(
    'success',
    'approve',
    'success',
    'success',
    'success',
    'success',
    'approve',
  );
  scratch.store().append({
    data: {
      result: {
        note: 'waiting on checks',
        ok: false,
        outcome: 'checks_pending',
        waitUntil: now().toISOString(),
      },
      step: 'ship',
    },
    itemId: id,
    type: 'run.recorded',
  });
  expect(cards().find((c) => c.id === id)).toMatchObject({
    note: 'waiting on checks',
    status: 'checking',
  });
});
