import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState, retitle } from './index.ts';

const scratch = scratchStore();

function create(idea: string): number {
  return createItem(scratch.store(), scratch.projectId(), idea);
}

test('a new item is at brainstorm, with you', () => {
  const state = itemState(
    scratch.store(),
    changeWorkflow,
    create('Add a dark mode'),
  );
  expect(state.step).toBe('brainstorm');
  expect(state.with).toEqual({
    type: 'operator',
  });
  expect(state.projectId).toBe(scratch.projectId());
});

test("the title is the idea's first line", () => {
  const id = create('\n  Add a dark mode  \nso night owls can read\n');
  expect(itemState(scratch.store(), changeWorkflow, id).title).toBe(
    'Add a dark mode',
  );
});

test('a long first line is cut at a word and ends in …', () => {
  const id = create(`${'word '.repeat(20)}end`);
  expect(itemState(scratch.store(), changeWorkflow, id).title).toBe(
    `${'word '.repeat(10).trim()}…`,
  );
});

test('a cut title drops the punctuation before its …', () => {
  const id = create(
    'Add a subtract function to math.ts, next to add, with a test',
  );
  expect(itemState(scratch.store(), changeWorkflow, id).title).toBe(
    'Add a subtract function to math.ts, next to add…',
  );
});

test('a single word longer than 50 is cut to 49 and …', () => {
  const id = create('x'.repeat(100));
  expect(itemState(scratch.store(), changeWorkflow, id).title).toBe(
    `${'x'.repeat(49)}…`,
  );
});

test('an idea with no text is refused, and no item is made', () => {
  expect(() => create(' \n\t\n')).toThrow(/^\[item\] an idea needs some text/);
  expect(scratch.store().items()).toEqual([]);
});

test('a retitle gives the item a new, cut title', () => {
  const id = create('new idea');
  retitle(scratch.store(), id, `  Reminders that ${'nudge '.repeat(10)}`);
  expect(itemState(scratch.store(), changeWorkflow, id).title).toBe(
    'Reminders that nudge nudge nudge nudge nudge…',
  );
});

test('a retitle event with no title is malformed', () => {
  const id = create('new idea');
  scratch.store().append({
    data: {},
    itemId: id,
    type: 'item.retitled',
  });
  expect(() => itemState(scratch.store(), changeWorkflow, id)).toThrow(
    `item #${id} has a malformed item.retitled event`,
  );
});

test('state is the same after the store is reopened', () => {
  const id = create('Add a dark mode');
  const before = itemState(scratch.store(), changeWorkflow, id);
  scratch.reopen();
  expect(itemState(scratch.store(), changeWorkflow, id)).toEqual(before);
});

test('asking for an item that does not exist throws', () => {
  expect(() => itemState(scratch.store(), changeWorkflow, 99)).toThrow(
    /no item #99/,
  );
});

test('an item without its item.created event throws', () => {
  const id = scratch.store().addItem(scratch.projectId());
  expect(() => itemState(scratch.store(), changeWorkflow, id)).toThrow(
    /item #1 has no item.created event/,
  );
});

test('a malformed item.created event throws', () => {
  const id = scratch.store().addItem(scratch.projectId());
  scratch.store().append({
    data: {
      idea: 1,
    },
    itemId: id,
    type: 'item.created',
  });
  expect(() => itemState(scratch.store(), changeWorkflow, id)).toThrow(
    /item #1 has a malformed item.created event/,
  );
});

test('a workflow missing its first step throws', () => {
  const id = create('Add a dark mode');
  const broken = {
    first: 'brainstorm',
    name: 'broken',
    steps: [],
  };
  expect(() => itemState(scratch.store(), broken, id)).toThrow(
    /workflow broken has no step brainstorm/,
  );
});
