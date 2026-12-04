import { expect, test } from 'bun:test';
import { createItem, itemState, move, settle } from '../item/index.ts';
import { scratchStore } from '../testing/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 3 * 3600 * 1000);
}

function create(...outcomes: Outcome[]): number {
  const id = createItem(scratch.store(), scratch.projectId(), 'Dark mode');
  for (const outcome of outcomes) {
    move(scratch.store(), w, id, outcome);
  }
  return id;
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
  create('success', 'approve', 'success', 'success', 'success', 'approve');
  const all = cards().map((c) => [
    c.status,
    c.note,
  ]);
  expect(all).toEqual([
    [
      'working',
      'with the pm',
    ],
    [
      'stuck',
      'gates failed twice in a row',
    ],
    [
      'working',
      'with ship',
    ],
  ]);
});

test('details list the artifacts and open pushbacks', () => {
  const id = create();
  settle(scratch.store(), w, id, {
    goal: 'dark mode',
    tier: 'medium',
  });
  const data = {
    note: 'too big',
    pushbackId: 1,
    step: 'approve',
  };
  scratch.store().append({
    data,
    itemId: id,
    type: 'pushback.opened',
  });
  const [card] = cards();
  expect(card?.tier).toBe('medium');
  expect(card?.detail).toEqual([
    'spec',
    '  {',
    '    "goal": "dark mode",',
    '    "tier": "medium"',
    '  }',
    '',
    'Open pushbacks',
    '  #1 at approve: too big',
  ]);
});

test('without a spec the tier is unknown', () => {
  create();
  expect(cards()[0]?.tier).toBe('?');
});

test('a approves for real and says where the item went', () => {
  const id = create('success');
  const said = source().act({
    itemId: id,
    kind: 'approve',
  });
  expect(said).toBe(`#${id} approved; now at build`);
  expect(itemState(scratch.store(), w, id).step).toBe('build');
});

test('r retries a stuck item for real', () => {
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

test('push back is not built yet, and the demo opens no sessions', () => {
  const id = create('success');
  expect(
    source().act({
      itemId: id,
      kind: 'push',
      text: 'no',
    }),
  ).toBe('TODO: pushing back lands with Task 9');
  expect(
    source().act({
      itemId: id,
      kind: 'open',
    }),
  ).toBe('sessions open only in the real command center');
});

test('enter opens the item with the given opener', () => {
  const id = create();
  const opens = storeSource(scratch.store(), w, {
    open: (itemId) => `#${itemId} open on the right`,
  });
  expect(
    opens.act({
      itemId: id,
      kind: 'open',
    }),
  ).toBe(`#${id} open on the right`);
});

test('an idea is added to the project igor runs in', () => {
  const inRepo = storeSource(scratch.store(), w, {
    now,
    projectId: scratch.projectId(),
  });
  expect(
    inRepo.act({
      kind: 'idea',
      text: 'Reminders',
    }),
  ).toMatch(/^#\d+ added$/);
  expect(cards().map((c) => c.title)).toEqual([
    'Reminders',
  ]);
});

test('a new idea opens its session straight away', () => {
  const opened: number[] = [];
  const opens = storeSource(scratch.store(), w, {
    open: (itemId) => {
      opened.push(itemId);
      return `#${itemId} open`;
    },
    projectId: scratch.projectId(),
  });
  const said = opens.act({
    kind: 'idea',
    text: 'Reminders',
  });
  expect(said).toBe(`#${opened[0]} open`);
  expect(opened).toHaveLength(1);
});

test('a focus request selects that item when the view reloads', () => {
  create();
  const wanted = create();
  const asked = [
    wanted,
  ];
  const focused = storeSource(scratch.store(), w, {
    focus: () => asked.pop(),
  });
  const view = focused.reload(focused.view());
  expect(view.cards[view.cursor]?.id).toBe(wanted);
});

test('outside a registered repo, an idea says how to add one', () => {
  expect(
    source().act({
      kind: 'idea',
      text: 'Reminders',
    }),
  ).toBe('run igor init in a repo to add ideas there');
});

test('the view keeps the operator’s place when it reloads', () => {
  create('success');
  const s = source();
  const moved = {
    ...s.view(),
    cursor: 0,
    filter: 'ig',
    pane: 'done' as const,
  };
  expect(s.reload(moved)).toMatchObject({
    filter: 'ig',
    pane: 'done',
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
  expect(at(5 * 60000)).toBe('5m');
  expect(at(2 * 86400000)).toBe('2d');
});

test('a done item reads as done', () => {
  create(
    'success',
    'approve',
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
