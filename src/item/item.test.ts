import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Store } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState } from './index.ts';

let dir: string;

let store: Store;

let projectId: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'igor-item-'));
  store = openStore(dir);
  projectId = store.addProject({ name: 'igor', path: '/repos/igor' }).id;
});

afterEach(async () => {
  store.close();
  await rm(dir, { force: true, recursive: true });
});

function create(idea: string): number {
  return createItem(store, projectId, idea);
}

test('a new item is at shape, with the pm', () => {
  const state = itemState(store, changeWorkflow, create('Add a dark mode'));
  expect(state.step).toBe('shape');
  expect(state.with).toEqual({ role: 'pm', type: 'role' });
  expect(state.projectId).toBe(projectId);
});

test("the title is the idea's first line", () => {
  const id = create('\n  Add a dark mode  \nso night owls can read\n');
  expect(itemState(store, changeWorkflow, id).title).toBe('Add a dark mode');
});

test('a long first line is cut at the last word within 50', () => {
  const id = create(`${'word '.repeat(20)}end`);
  expect(itemState(store, changeWorkflow, id).title).toBe(
    'word '.repeat(10).trim(),
  );
});

test('a single word longer than 50 is cut at 50', () => {
  const id = create('x'.repeat(100));
  expect(itemState(store, changeWorkflow, id).title).toBe('x'.repeat(50));
});

test('an idea with no text is refused, and no item is made', () => {
  expect(() => create(' \n\t\n')).toThrow(/^\[item\] an idea needs some text/);
  expect(store.items()).toEqual([]);
});

test('state is the same after the store is reopened', () => {
  const id = create('Add a dark mode');
  const before = itemState(store, changeWorkflow, id);
  store.close();
  store = openStore(dir);
  expect(itemState(store, changeWorkflow, id)).toEqual(before);
});

test('asking for an item that does not exist throws', () => {
  expect(() => itemState(store, changeWorkflow, 99)).toThrow(/no item #99/);
});

test('an item without its item.created event throws', () => {
  const id = store.addItem(projectId);
  expect(() => itemState(store, changeWorkflow, id)).toThrow(
    /item #1 has no item.created event/,
  );
});

test('a malformed item.created event throws', () => {
  const id = store.addItem(projectId);
  store.append({ data: { idea: 1 }, itemId: id, type: 'item.created' });
  expect(() => itemState(store, changeWorkflow, id)).toThrow(
    /item #1 has a malformed item.created event/,
  );
});

test('a workflow missing its first step throws', () => {
  const id = create('Add a dark mode');
  const broken = { first: 'shape', name: 'broken', steps: [] };
  expect(() => itemState(store, broken, id)).toThrow(
    /workflow broken has no step shape/,
  );
});
