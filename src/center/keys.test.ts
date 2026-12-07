import { expect, test } from 'bun:test';
import { onKey, splitKeys } from './keys.ts';
import type { Card, View } from './view.ts';

function card(id: number, status: Card['status']): Card {
  return {
    id,
    status,
    at: '2026-12-01T00:00:00.000Z',
    note: '',
    project: id > 5 ? 'acme/site' : 'acme/api',
    since: '1h',
    step: 'shape',
    steps: [
      'shape',
    ],
    tier: 'low',
    title: '',
  };
}

const start: View = {
  cards: [
    card(1, 'waiting'),
    card(2, 'waiting'),
    card(9, 'working'),
  ],
  cursor: 0,
  filter: '',
  frame: 0,
  instance: 'demo',
  pane: 'needs',
  stats: '',
};

function press(view: View, ...keys: string[]): ReturnType<typeof onKey> {
  let result: ReturnType<typeof onKey> = {
    view,
  };
  for (const key of keys) {
    result = onKey(result.view, key);
  }
  return result;
}

test('j, k and the arrows move within the focused pane', () => {
  expect(press(start, 'j', 'j', 'j', 'j').view.cursor).toBe(1);
  expect(press(start, '\x1b[B', '\x1b[A', 'k', 'k').view.cursor).toBe(0);
});

test('number keys jump to a card in the pane', () => {
  expect(press(start, '2').view.cursor).toBe(1);
  expect(press(start, '3').view.cursor).toBe(0);
});

test('tab and shift-tab move between panes, skipping empty ones', () => {
  const withDone = {
    ...start,
    cards: [
      ...start.cards,
      card(4, 'done'),
    ],
  };
  const once = press(withDone, 'j', '\t').view;
  expect(once).toMatchObject({
    cursor: 0,
    pane: 'working',
  });
  expect(press(once, '\t').view.pane).toBe('finished');
  expect(press(once, '\t', '\t').view.pane).toBe('needs');
  expect(press(withDone, '\x1b[Z').view.pane).toBe('finished');
  expect(press(withDone, '\x1b[Z', '\x1b[Z').view.pane).toBe('working');
});

test('a approves an item that waits on the operator', () => {
  expect(press(start, 'a').action).toEqual({
    itemId: 1,
    kind: 'approve',
  });
});

test('a on an item not waiting on the operator says so instead', () => {
  const result = press(start, '\t', 'a');
  expect(result.action).toBeUndefined();
  expect(result.view.message).toBe("#9 isn't waiting on you");
});

test('enter asks to open the item’s session', () => {
  expect(press(start, 'j', '\r').action).toEqual({
    itemId: 2,
    kind: 'open',
  });
});

test('p opens a prompt; typing and enter push back with the text', () => {
  const result = press(start, 'p', 't', 'o', 'o', 'x', '\x7f', ' ', 'b', '\r');
  expect(result.action).toEqual({
    itemId: 1,
    kind: 'push',
    text: 'too b',
  });
  expect(result.view.prompt).toBeUndefined();
});

test('n asks for an idea; enter adds it', () => {
  const result = press(start, 'n', 'h', 'i', '\r');
  expect(result.action).toEqual({
    kind: 'idea',
    text: 'hi',
  });
  expect(result.view.prompt).toBeUndefined();
});

test('? asks for help', () => {
  expect(press(start, '?').action).toEqual({
    kind: 'help',
  });
});

test('an empty idea adds nothing', () => {
  expect(press(start, 'n', ' ', '\r').action).toBeUndefined();
});

test('r asks for a reason and retries', () => {
  const result = press(start, 'r', 'o', 'k', '\r');
  expect(result.action).toEqual({
    itemId: 1,
    kind: 'retry',
    text: 'ok',
  });
});

test('esc in a prompt cancels with no action', () => {
  const result = press(start, 'p', 'n', 'o', '\x1b');
  expect(result.action).toBeUndefined();
  expect(result.view.prompt).toBeUndefined();
});

test('/ filters by project as you type; esc clears it', () => {
  const typed = press(start, 'j', '/', 's', 'i', 't', 'e').view;
  expect(typed).toMatchObject({
    cursor: 0,
    filter: 'site',
  });
  expect(press(typed, '\r').view.prompt).toBeUndefined();
  expect(press(typed, '\r').view.filter).toBe('site');
  expect(press(typed, '\x1b').view.filter).toBe('');
});

test('q quits, and so does ctrl-c', () => {
  expect(press(start, 'q').action).toEqual({
    kind: 'quit',
  });
  expect(press(start, '\x03').action).toEqual({
    kind: 'quit',
  });
});

test('item keys on an empty list say nothing is selected', () => {
  const empty = {
    ...start,
    cards: [],
  };
  expect(press(empty, 'a').view.message).toBe('Nothing selected');
});

test('any key clears the last message', () => {
  const noted = press(start, '3', 'a').view;
  expect(press(noted, 'k').view.message).toBeUndefined();
});

test('splitKeys breaks a chunk of input into single keys', () => {
  expect(splitKeys('jj\x1b[Ba\x1b')).toEqual([
    'j',
    'j',
    '\x1b[B',
    'a',
    '\x1b',
  ]);
  expect(splitKeys('\x1b[A\x1b[A')).toEqual([
    '\x1b[A',
    '\x1b[A',
  ]);
});

test('s, a, a reason and enter abandon, keeping the branch', () => {
  const asked = press(start, 's').view.prompt;
  expect(asked?.label).toBe('Stop #1: [a]bandon?');
  const reason = press(start, 's', 'a').view.prompt;
  expect(reason?.label).toBe('Abandon #1, reason');
  const typed = press(start, 's', 'a', 'n', 'o', '\r');
  expect(typed.view.prompt?.label).toBe('Delete the branch? (y/N)');
  expect(typed.action).toBeUndefined();
  expect(press(start, 's', 'a', 'n', 'o', '\r', '\r').action).toEqual({
    deleteBranch: false,
    itemId: 1,
    kind: 'abandon',
    text: 'no',
  });
});

test('y at the last question deletes the branch too', () => {
  const result = press(start, 's', 'a', 'n', 'o', '\r', 'y');
  expect(result.action).toEqual({
    deleteBranch: true,
    itemId: 1,
    kind: 'abandon',
    text: 'no',
  });
  expect(result.view.prompt).toBeUndefined();
});

test('stopping cancels on esc or an unknown key, and needs a reason', () => {
  expect(press(start, 's', '\x1b').view.prompt).toBeUndefined();
  expect(press(start, 's', 'x').view.prompt).toBeUndefined();
  expect(press(start, 's', 'a', '\x1b').view.prompt).toBeUndefined();
  expect(press(start, 's', 'a', ' ', '\r').view.prompt?.label).toBe(
    'Abandon #1, reason',
  );
  expect(press(start, 's', 'a', 'n', '\r', '\x1b').action).toBeUndefined();
});

test('a finished item cannot be stopped', () => {
  const done = {
    ...start,
    cards: [
      card(4, 'done'),
    ],
    pane: 'finished' as const,
  };
  expect(press(done, 's').view.message).toBe('#4 is finished');
});
