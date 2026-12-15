import { expect, test } from 'bun:test';
import type { Card, Status, View } from './view.ts';
import { boardOf, inPane } from './view.ts';
import { press } from './world.ts';

function viewOf(status: Status, over: Partial<Card> = {}): View {
  const card: Card = {
    status,
    at: '2026-12-01T00:00:00.000Z',
    id: 1,
    note: '',
    project: 'acme/api',
    since: '1h',
    step: 'review',
    steps: [
      'review',
    ],
    tier: 'low',
    title: '',
    ...over,
  };
  const view: View = {
    cards: [
      card,
    ],
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'needs',
    stats: '',
  };
  return {
    ...view,
    pane:
      [
        ...boardOf('needs'),
        ...boardOf('finished'),
      ].find((p) => inPane(view, p).length > 0) ?? 'needs',
  };
}

const waiting = viewOf('waiting');

function label(view: View, ...keys: string[]): string | undefined {
  return press(view, ...keys).view.prompt?.label;
}

test('s, a, a reason and enter abandon, keeping the branch', () => {
  expect(label(waiting, 's')).toBe('Stop #1: [s]helve or [a]bandon?');
  expect(label(waiting, 's', 'a')).toBe('Abandon #1, reason');
  const typed = press(waiting, 's', 'a', 'n', 'o', '\r');
  expect(typed.view.prompt?.label).toBe('Delete the branch? (y/N)');
  expect(typed.action).toBeUndefined();
  expect(press(waiting, 's', 'a', 'n', 'o', '\r', '\r').action).toEqual({
    deleteBranch: false,
    itemId: 1,
    kind: 'abandon',
    text: 'no',
  });
});

test('y at the last question deletes the branch too', () => {
  const result = press(waiting, 's', 'a', 'n', 'o', '\r', 'y');
  expect(result.action).toEqual({
    deleteBranch: true,
    itemId: 1,
    kind: 'abandon',
    text: 'no',
  });
  expect(result.view.prompt).toBeUndefined();
});

test('stopping cancels on esc or an unknown key, and needs a reason', () => {
  expect(press(waiting, 's', '\x1b').view.prompt).toBeUndefined();
  expect(press(waiting, 's', 'x').view.prompt).toBeUndefined();
  expect(press(waiting, 's', 'r').action).toBeUndefined();
  expect(press(waiting, 's', 'a', '\x1b').view.prompt).toBeUndefined();
  expect(label(waiting, 's', 'a', ' ', '\r')).toBe('Abandon #1, reason');
  expect(press(waiting, 's', 'a', 'n', '\r', '\x1b').action).toBeUndefined();
});

test('s, s, a reason and enter shelve the item', () => {
  expect(label(waiting, 's', 's')).toBe('Shelve #1, reason');
  expect(label(waiting, 's', 's', '\r')).toBe('Shelve #1, reason');
  const result = press(waiting, 's', 's', 'l', 'a', 't', '\x7f', 'x', '\r');
  expect(result.action).toEqual({
    itemId: 1,
    kind: 'shelve',
    text: 'lax',
  });
  expect(result.view.prompt).toBeUndefined();
});

test('a shelved item resumes on r, or is abandoned on a', () => {
  const shelved = viewOf('shelved');
  expect(label(shelved, 's')).toBe('#1 is shelved: [r]esume or [a]bandon?');
  expect(press(shelved, 's', 'r').action).toEqual({
    itemId: 1,
    kind: 'resume',
  });
  expect(label(shelved, 's', 's')).toBeUndefined();
  expect(label(shelved, 's', 'a')).toBe('Abandon #1, reason');
});

test('an abandoned item is restored on y', () => {
  const abandoned = viewOf('abandoned', {
    restoresAt: 'review',
  });
  expect(label(abandoned, 's')).toBe('Restore #1? (y/N)');
  expect(press(abandoned, 's', 'y').action).toEqual({
    itemId: 1,
    kind: 'restore',
  });
  expect(press(abandoned, 's', 'n').action).toBeUndefined();
  expect(press(abandoned, 's', '\r').view.prompt).toBeUndefined();
});

test('restoring says when the item restarts at an earlier step', () => {
  const gone = viewOf('abandoned', {
    restoresAt: 'build',
  });
  expect(label(gone, 's')).toBe(
    'Restore #1? The branch is gone, so it restarts at build. (y/N)',
  );
});

test('a done item cannot be stopped', () => {
  expect(press(viewOf('done'), 's').view.message).toBe('#1 is finished');
});
