import { expect, test } from 'bun:test';
import { render } from './render.ts';
import { plain } from './spans.ts';
import type { Card, View } from './view.ts';
import { press } from './world.ts';

const names = [
  'zeta',
  'alpha',
  'mike',
  'bravo',
  'echo',
  'kilo',
  'golf',
  'hotel',
  'india',
  'juliet',
  'lima',
  'delta',
];

function card(project: string): Card {
  return {
    project,
    at: '2026-12-01T00:00:00.000Z',
    id: 1,
    note: '',
    since: '1h',
    status: 'waiting',
    step: 'brainstorm',
    steps: [
      'brainstorm',
    ],
    tier: 'low',
    title: '',
  };
}

function createView(count: number, over: Partial<View> = {}): View {
  return {
    cards: [],
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'needs',
    projects: names.slice(0, count).map((name, i) => ({
      name,
      id: i + 1,
    })),
    stats: '',
    ...over,
  };
}

function picked(view: View, ...keys: string[]): number | undefined {
  const { action } = press(view, 'n', ...keys, '\r');
  return action?.kind === 'brainstorm' ? action.projectId : undefined;
}

test('n with one project starts its brainstorm with no picker', () => {
  const result = press(createView(1), 'n');
  expect(result.action).toEqual({
    kind: 'brainstorm',
    projectId: 1,
  });
  expect(result.view.picker).toBeUndefined();
});

test('n with no projects says how to add one', () => {
  expect(press(createView(0), 'n').view.message).toBe(
    'run igor init in a repo to brainstorm there',
  );
});

test('the picker lists projects alphabetically, numbered from 1', () => {
  const view = press(createView(3), 'n').view;
  const lines = render(view, 60, 12).map(plain);
  expect(lines.filter((l) => /\d {2}\w/.test(l))).toEqual([
    `│▌ 1  alpha${' '.repeat(48)}│`,
    `│  2  mike${' '.repeat(49)}│`,
    `│  3  zeta${' '.repeat(49)}│`,
  ]);
  expect(lines.at(-1)).toStartWith(' j/k move · 1-3 jump · ⏎ start · esc');
});

test('arrows and j/k move the highlight and stop at the ends', () => {
  const view = createView(3);
  expect(picked(view, 'j')).toBe(3);
  expect(picked(view, '\x1b[B', '\x1b[B', 'j')).toBe(1);
  expect(picked(view, 'k', '\x1b[A')).toBe(2);
});

test('typed digits build a number and jump to that project', () => {
  const view = createView(12);
  expect(picked(view, '1', '2')).toBe(1);
  expect(picked(view, '4')).toBe(5);
  expect(picked(view, '1', '0')).toBe(11);
  expect(picked(view, '1', '2', '3')).toBe(12);
});

test('a number with no project keeps the highlight', () => {
  const view = createView(3);
  expect(picked(view, 'j', '9')).toBe(3);
  expect(picked(view, '2', '0')).toBe(3);
});

test('esc closes the picker with no action', () => {
  const result = press(createView(3), 'n', '\x1b');
  expect(result.action).toBeUndefined();
  expect(result.view.picker).toBeUndefined();
});

test('the highlight starts on the selected card’s project', () => {
  const view = createView(3, {
    cards: [
      card('zeta'),
    ],
    home: 3,
  });
  expect(picked(view)).toBe(1);
});

test('with no card, the highlight starts on the home project', () => {
  expect(
    picked(
      createView(3, {
        home: 3,
      }),
    ),
  ).toBe(3);
});
