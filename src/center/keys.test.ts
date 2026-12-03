import { expect, test } from 'bun:test';
import { onKey, splitKeys } from './keys.ts';
import type { Row, View } from './view.ts';

function row(id: number, isWaitingOnOperator = true): Row {
  return {
    id,
    isWaitingOnOperator,
    age: '1h',
    isRunning: !isWaitingOnOperator,
    isStuck: false,
    project: id > 5 ? 'owner/site' : 'owner/repo',
    step: 'shape',
    tier: 'low',
  };
}

const start: View = {
  cursor: 0,
  filter: '',
  instance: 'demo',
  rows: [row(1), row(2), row(9, false)],
  section: 'all',
  stats: '',
};

function press(view: View, ...keys: string[]): ReturnType<typeof onKey> {
  let result: ReturnType<typeof onKey> = { view };
  for (const key of keys) {
    result = onKey(result.view, key);
  }
  return result;
}

test('j, k and the arrows move the cursor and stop at the ends', () => {
  expect(press(start, 'j', 'j', 'j', 'j').view.cursor).toBe(2);
  expect(press(start, '\x1b[B', '\x1b[A', 'k', 'k').view.cursor).toBe(0);
});

test('tab cycles the sections and puts the cursor at the top', () => {
  const once = press(start, 'j', '\t').view;
  expect(once.section).toBe('score');
  expect(once.cursor).toBe(0);
  expect(press(once, '\t').view.section).toBe('inbox');
});

test('a approves an item that waits on the operator', () => {
  expect(press(start, 'a').action).toEqual({ itemId: 1, kind: 'approve' });
});

test('a on an item not waiting on the operator says so instead', () => {
  const result = press(start, 'j', 'j', 'a');
  expect(result.action).toBeUndefined();
  expect(result.view.message).toBe("#9 isn't waiting on you");
});

test('p opens a prompt; typing and enter push back with the text', () => {
  const result = press(start, 'p', 't', 'o', 'o', 'x', '\x7f', ' ', 'b', '\r');
  expect(result.action).toEqual({ itemId: 1, kind: 'push', text: 'too b' });
  expect(result.view.prompt).toBeUndefined();
});

test('r asks for a reason and retries', () => {
  const result = press(start, 'r', 'o', 'k', '\r');
  expect(result.action).toEqual({ itemId: 1, kind: 'retry', text: 'ok' });
});

test('esc in a prompt cancels with no action', () => {
  const result = press(start, 'p', 'n', 'o', '\x1b');
  expect(result.action).toBeUndefined();
  expect(result.view.prompt).toBeUndefined();
});

test('/ filters by project as you type; esc clears it', () => {
  const typed = press(start, 'j', '/', 's', 'i', 't', 'e').view;
  expect(typed.filter).toBe('site');
  expect(typed.cursor).toBe(0);
  expect(press(typed, '\r').view).toMatchObject({ filter: 'site' });
  expect(press(typed, '\r').view.prompt).toBeUndefined();
  expect(press(typed, '\x1b').view.filter).toBe('');
});

test('enter opens the item; q goes back, then quits', () => {
  const opened = press(start, 'j', '\r');
  expect(opened.view.detail).toBe(2);
  expect(opened.action).toEqual({ itemId: 2, kind: 'show' });
  const back = press(opened.view, 'q');
  expect(back.view.detail).toBeUndefined();
  expect(back.action).toBeUndefined();
  expect(press(back.view, 'q').action).toEqual({ kind: 'quit' });
});

test('esc also leaves an open item', () => {
  expect(press(start, '\r', '\x1b').view.detail).toBeUndefined();
});

test('item keys on an empty list say nothing is selected', () => {
  const empty = { ...start, rows: [] };
  expect(press(empty, 'a').view.message).toBe('Nothing selected');
  expect(press(empty, '\r').view.detail).toBeUndefined();
});

test('any key clears the last message', () => {
  const noted = press(start, 'j', 'j', 'a').view;
  expect(press(noted, 'k').view.message).toBeUndefined();
});

test('splitKeys breaks a chunk of input into single keys', () => {
  expect(splitKeys('jj\x1b[Ba\x1b')).toEqual(['j', 'j', '\x1b[B', 'a', '\x1b']);
  expect(splitKeys('\x1b[A\x1b[A')).toEqual(['\x1b[A', '\x1b[A']);
});
