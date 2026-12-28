import { expect, test } from 'bun:test';
import { itemState, move } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 3 * 3_600 * 1_000);
}

function create(...outcomes: Outcome[]): number {
  return itemAt(scratch, workflow, outcomes);
}

const toPr: Outcome[] = [
  'success',
  'approve',
  'go',
  'success',
  'success',
  'success',
  'success',
];

function createSource(): ReturnType<typeof storeSource> {
  return storeSource(scratch.store(), workflow, {
    now,
  });
}

function cards(): ReturnType<ReturnType<typeof storeSource>['view']>['cards'] {
  return createSource().view().cards;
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
      steps: workflow.steps.map((s) => s.name),
      title: 'Dark mode',
    }),
  ]);
});

test('status follows who has the item, done and stuck', () => {
  create();
  create('success', 'approve', 'go', 'success', 'fail', 'success', 'fail');
  create(...toPr);
  create(...toPr, 'success', 'approve');
  const all = cards().map((c) => [
    c.status,
    c.note,
  ]);
  expect(all).toEqual([
    [
      'waiting',
      '⏎ to brainstorm it',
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
  const said = createSource().act({
    itemId: id,
    kind: 'approve',
  });
  expect(said).toBe(`#${id} approved; now at ready`);
  expect(itemState(scratch.store(), workflow, id).step).toBe('ready');
});

test('r retries a stuck item', () => {
  const id = create(
    'success',
    'approve',
    'go',
    'success',
    'fail',
    'success',
    'fail',
  );
  const said = createSource().act({
    itemId: id,
    kind: 'retry',
    text: 'fixed lint',
  });
  expect(said).toBe(`#${id} retried`);
  expect(itemState(scratch.store(), workflow, id).stuck).toBeNull();
});

test('a refused action comes back as the message', () => {
  const id = create();
  const said = createSource().act({
    itemId: id,
    kind: 'retry',
    text: 'x',
  });
  expect(said).toBe(`item #${id} is not stuck`);
});

test('p pushes back and says where the item went', () => {
  const id = create('success');
  expect(
    createSource().act({
      itemId: id,
      kind: 'push',
      text: 'Too big; split it',
    }),
  ).toBe(`#${id} pushed back to brainstorm`);
  expect(cards()[0]?.step).toBe('brainstorm');
});

test('a refused push back comes back as the message', () => {
  const id = create('success', 'approve', 'go');
  expect(
    createSource().act({
      itemId: id,
      kind: 'push',
      text: 'no',
    }),
  ).toBe(`item #${id} at build is not waiting on you`);
});

test('opening a session needs the real command center, and says so', () => {
  expect(
    createSource().act({
      itemId: create(),
      kind: 'open',
    }),
  ).toBe('sessions open only in the real command center');
});

test('the view keeps the operator’s place when it reloads', () => {
  create('success');
  const source = createSource();
  const moved = {
    ...source.view(),
    cursor: 0,
    filter: 'ig',
    pane: 'needs' as const,
  };
  expect(source.reload(moved)).toMatchObject({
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
    return storeSource(scratch.store(), workflow, {
      now: later,
    }).view().cards[0]?.since;
  }
  expect(at(0)).toBe('now');
  expect(storeSource(scratch.store(), workflow).view().cards[0]?.since).toBe(
    'now',
  );
  expect(at(5 * 60_000)).toBe('5m');
  expect(at(2 * 86_400_000)).toBe('2d');
});

test('a done item reads as done', () => {
  create(
    'success',
    'approve',
    'go',
    'success',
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
    createSource().act({
      kind: 'quit',
    }),
  ).toBe('');
});

test('an item sent back by a failure says why, in one line', () => {
  const id = create(
    'success',
    'approve',
    'go',
    'success',
    'success',
    'success',
    'success',
  );
  move(scratch.store(), workflow, id, 'success');
  move(scratch.store(), workflow, id, 'approve');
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
  move(scratch.store(), workflow, id, 'fail');
  expect(cards().find((c) => c.id === id)?.note).toBe(
    'ship failed: Automatic merge failed',
  );
});

test('a run waiting with a note is checking, with that note', () => {
  const id = create(
    'success',
    'approve',
    'go',
    'success',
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
