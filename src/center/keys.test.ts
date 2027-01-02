import { expect, test } from 'bun:test';
import { splitKeys } from './keys.ts';
import type { Card, View } from './view.ts';
import { press } from './world.ts';

function card(id: number, status: Card['status']): Card {
  return {
    id,
    status,
    at: '2026-12-01T00:00:00.000Z',
    note: '',
    project: id > 5 ? 'acme/site' : 'acme/api',
    since: '1h',
    step: 'brainstorm',
    steps: [
      'brainstorm',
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

test('j, k and the arrows move within the focused pane', () => {
  expect(press(start, 'j', 'j', 'j', 'j').view.cursor).toBe(1);
  expect(press(start, '\x1b[B', '\x1b[A', 'k', 'k').view.cursor).toBe(0);
});

test('number keys jump to a card in the pane', () => {
  expect(press(start, '2').view.cursor).toBe(1);
  expect(press(start, '3').view.cursor).toBe(0);
});

test('tab and shift-tab move between panes, skipping empty ones', () => {
  const withReady = {
    ...start,
    cards: [
      ...start.cards,
      card(4, 'ready'),
      card(5, 'done'),
    ],
  };
  const once = press(withReady, 'j', '\t').view;
  expect(once).toMatchObject({
    cursor: 0,
    pane: 'backlog',
  });
  expect(press(once, '\t').view.pane).toBe('working');
  expect(press(once, '\t', '\t').view.pane).toBe('needs');
  expect(press(withReady, '\x1b[Z').view.pane).toBe('working');
  expect(press(withReady, '\x1b[Z', '\x1b[Z').view.pane).toBe('backlog');
});

test('f flips to shelved and finished, and back', () => {
  const withDone = {
    ...start,
    cards: [
      ...start.cards,
      card(5, 'done'),
    ],
  };
  const flipped = press(withDone, 'j', 'f').view;
  expect(flipped).toMatchObject({
    cursor: 0,
    pane: 'finished',
  });
  expect(press(flipped, '\t').view.pane).toBe('finished');
  expect(press(flipped, 'f').view.pane).toBe('needs');
  expect(press(start, 'f').view.pane).toBe('shelved');
});

test('a approves an item that waits on the operator', () => {
  const atApprove = {
    ...card(1, 'waiting'),
    step: 'approve',
  };
  expect(
    press(
      {
        ...start,
        cards: [
          atApprove,
        ],
      },
      'a',
    ).action,
  ).toEqual({
    itemId: 1,
    kind: 'approve',
  });
});

test('a on an item not waiting on the operator says so instead', () => {
  const atBuild = {
    ...card(9, 'waiting'),
    step: 'build',
  };
  const result = press(
    {
      ...start,
      cards: [
        atBuild,
      ],
    },
    'a',
  );
  expect(result.action).toBeUndefined();
  expect(result.view.message).toBe("#9 isn't waiting for approval");
});

test('m only authorizes a reviewed PR for merge', () => {
  const atReview = {
    ...card(3, 'waiting'),
    step: 'review',
  };
  const view = {
    ...start,
    cards: [
      atReview,
    ],
  };
  expect(press(view, 'm').action).toEqual({
    itemId: 3,
    kind: 'merge',
  });
  expect(press(start, 'm').view.message).toBe("#1 isn't waiting to merge");
});

test('g starts an item waiting at approve or ready', () => {
  const atApprove = {
    ...card(3, 'waiting'),
    step: 'approve',
  };
  const view = {
    ...start,
    cards: [
      atApprove,
      card(4, 'ready'),
    ],
  };
  expect(press(view, 'g').action?.kind).toBe('go');
  expect(press(view, '\t', 'g').action).toHaveProperty('itemId', 4);
});

test('g on an item not waiting to start says so instead', () => {
  const result = press(start, 'g');
  expect(result.action).toBeUndefined();
  expect(result.view.message).toBe("#1 isn't waiting to start");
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

test('? asks for help', () => {
  expect(press(start, '?').action).toEqual({
    kind: 'help',
  });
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
