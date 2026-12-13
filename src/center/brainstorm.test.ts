import { expect, test } from 'bun:test';
import type { Card, View } from './view.ts';
import { press } from './world.ts';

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
    projects: [
      'zeta',
      'alpha',
      'mike',
    ]
      .slice(0, count)
      .map((name, i) => ({
        name,
        id: i + 1,
      })),
    stats: '',
    ...over,
  };
}

function started(view: View): number | undefined {
  const { action } = press(view, 'n');
  return action?.kind === 'brainstorm' ? action.projectId : undefined;
}

test('n with one project starts its brainstorm', () => {
  expect(press(createView(1), 'n').action).toEqual({
    kind: 'brainstorm',
    projectId: 1,
  });
});

test('n with no projects says how to add one', () => {
  expect(press(createView(0), 'n').view.message).toBe(
    'run igor init in a repo to brainstorm there',
  );
});

test('n starts in the selected card’s project', () => {
  const view = createView(3, {
    cards: [
      card('zeta'),
    ],
    home: 3,
  });
  expect(started(view)).toBe(1);
});

test('with no card, n starts in the project igor runs in', () => {
  expect(
    started(
      createView(3, {
        home: 3,
      }),
    ),
  ).toBe(3);
});

test('otherwise n starts in the first project alphabetically', () => {
  expect(started(createView(3))).toBe(2);
});
