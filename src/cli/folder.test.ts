import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import { openStore } from '../store/index.ts';
import { follow, itemFolder } from './folder.ts';

function createWorld(): {
  itemId: number;
  s: ReturnType<typeof openStore>;
  state: string;
} {
  const state = mkdtempSync(join(tmpdir(), 'igor-folder-'));
  const store = openStore(state);
  const project = store.addProject({
    name: 'api',
    path: '/code/api',
  });
  return {
    state,
    itemId: createItem(store, project.id, 'an idea'),
    s: store,
  };
}

test("an item's folder is its project root until it has a worktree", () => {
  const { itemId, s: store, state } = createWorld();
  expect(itemFolder(store, state, itemId)).toBe('/code/api');
  mkdirSync(join(state, 'worktrees', String(itemId)), {
    recursive: true,
  });
  expect(itemFolder(store, state, itemId)).toBe(
    join(state, 'worktrees', String(itemId)),
  );
});

test('an unknown item has no folder', () => {
  const { s: store, state } = createWorld();
  expect(itemFolder(store, state, 99)).toBeUndefined();
});

test('follow applies a folder only when it changes', () => {
  const applied: string[] = [];
  const to = follow((folder) => applied.push(folder));
  to('/a');
  to('/a');
  to(undefined);
  to('/b');
  to('/a');
  expect(applied).toEqual([
    '/a',
    '/b',
    '/a',
  ]);
});
