import { expect, test } from 'bun:test';
import { createItem } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function create(): number {
  return createItem(scratch.store(), scratch.projectId(), 'Dark mode');
}

test('enter opens the item with the given opener', () => {
  const id = create();
  const opens = storeSource(scratch.store(), workflow, {
    open: (itemId) => `#${itemId} open on the right`,
  });
  expect(
    opens.act({
      itemId: id,
      kind: 'open',
    }),
  ).toBe(`#${id} open on the right`);
});

function opener(isUp: boolean): (itemId: number) => string {
  const source = storeSource(scratch.store(), workflow, {
    isWorkerUp: () => isUp,
    open: (itemId) => `#${itemId} session`,
    watch: (itemId) => `#${itemId} watch`,
  });
  return (itemId) =>
    source.act({
      itemId,
      kind: 'open',
    }) ?? '';
}

test('enter watches a run Igor is doing, else opens the session', () => {
  const id = itemAt(scratch, workflow, [
    'success',
    'approve',
    'go',
  ]);
  expect(opener(true)(id)).toBe(`#${id} session`);
  scratch.store().append({
    data: {
      step: 'build',
    },
    itemId: id,
    type: 'run.started',
  });
  expect(opener(true)(id)).toBe(`#${id} watch`);
  expect(opener(false)(id)).toBe(`#${id} session`);
});

test('a new idea opens its session straight away', () => {
  const opened: number[] = [];
  const opens = storeSource(scratch.store(), workflow, {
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

test('the shared selection picks the highlighted item', () => {
  create();
  const wanted = create();
  const shared = storeSource(scratch.store(), workflow, {
    selection: {
      get: () => wanted,
      set: () => undefined,
    },
  });
  const view = shared.reload(shared.view());
  expect(view.cards[view.cursor]?.id).toBe(wanted);
});

test('selecting an item shares it', () => {
  const shared: number[] = [];
  const source = storeSource(scratch.store(), workflow, {
    selection: {
      get: () => undefined,
      set: (itemId) => {
        shared.push(itemId);
      },
    },
  });
  source.select?.(5);
  expect(shared).toEqual([
    5,
  ]);
});

test('help opens the given help, or lists the keys', () => {
  const helped = storeSource(scratch.store(), workflow, {
    help: () => 'shown',
  });
  expect(
    helped.act({
      kind: 'help',
    }),
  ).toBe('shown');
  expect(
    storeSource(scratch.store(), workflow).act({
      kind: 'help',
    }),
  ).toContain('n new idea');
});

test('an idea is added to the project igor runs in', () => {
  const inRepo = storeSource(scratch.store(), workflow, {
    projectId: scratch.projectId(),
  });
  expect(
    inRepo.act({
      kind: 'idea',
      text: 'Reminders',
    }),
  ).toMatch(/^#\d+ added$/);
  expect(
    storeSource(scratch.store(), workflow)
      .view()
      .cards.map((c) => c.title),
  ).toEqual([
    'Reminders',
  ]);
});

test('outside a registered repo, an idea says how to add one', () => {
  expect(
    storeSource(scratch.store(), workflow).act({
      kind: 'idea',
      text: 'Reminders',
    }),
  ).toBe('run igor init in a repo to add ideas there');
});
