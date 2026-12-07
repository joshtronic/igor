import { expect, test } from 'bun:test';
import { render } from './render.ts';
import { plain } from './spans.ts';
import type { Card, Status, View } from './view.ts';

function card(id: number, status: Status, over: Partial<Card> = {}): Card {
  return {
    id,
    status,
    at: '2026-12-01T00:00:00.000Z',
    note: `note for #${id}`,
    project: 'acme/api',
    since: '1h',
    step: 'review',
    steps: [
      'shape',
      'review',
    ],
    tier: 'low',
    title: `Title ${id}`,
    ...over,
  };
}

const cards = [
  card(9, 'waiting'),
  card(7, 'stuck', {
    note: 'gates failed: tests',
    step: 'gates',
  }),
  card(11, 'checking', {
    note: 'waiting on checks',
    step: 'ship',
  }),
  card(14, 'working', {
    step: 'build',
  }),
  card(15, 'queued', {
    step: 'shape',
  }),
  card(3, 'done', {
    at: '2026-12-01T00:00:00.000Z',
  }),
  card(5, 'abandoned', {
    at: '2026-12-03T00:00:00.000Z',
  }),
];

function view(over: Partial<View> = {}): View {
  return {
    cards,
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'needs',
    stats: 'this week: shipped 1 · pushbacks 0 · retried 0 · stuck 1',
    ...over,
  };
}

function screen(v: View, cols = 120, rows = 24): string[] {
  return render(v, cols, rows).map(plain);
}

function lineWith(lines: string[], text: string): number {
  return lines.findIndex((l) => l.includes(text));
}

test('from 100 columns the board shows four panes, two by two', () => {
  const lines = screen(view());
  const top = lineWith(lines, '┌ Needs you 2');
  expect(top).toBe(1);
  expect(lines[top]).toContain('┌ Working 2');
  const bottom = lineWith(lines, '┌ Backlog 1');
  expect(bottom).toBeGreaterThan(top);
  expect(lines[bottom]).toContain('┌ Finished 2');
});

test('every board line is exactly the screen width', () => {
  for (const cols of [
    100,
    141,
  ]) {
    for (const line of screen(view(), cols)) {
      expect(line).toHaveLength(cols);
    }
  }
});

test('each pane lists its cards in pipeline order', () => {
  const text = screen(view()).join('\n');
  expect(text.indexOf('#7 ')).toBeLessThan(text.indexOf('#9 '));
  expect(text.indexOf('#14 ')).toBeLessThan(text.indexOf('#11 '));
  expect(text.indexOf('#5 ')).toBeLessThan(text.indexOf('#3 '));
});

test('a board card is one line: status, id, step, note and age', () => {
  const text = screen(view()).join('\n');
  expect(text).toMatch(/▌✗ #7 +gates +gates failed: tests +1h │/);
  expect(text).toMatch(/· #15 +shape +note for #15/);
});

function marked(v: View): string[] {
  return screen(v).filter((l) => l.includes('▌'));
}

test('only the focused pane marks its selected card', () => {
  expect(marked(view())).toHaveLength(1);
  expect(marked(view())[0]).toContain('#7 ');
  const finished = view({
    pane: 'finished',
  });
  expect(marked(finished)).toHaveLength(1);
  expect(marked(finished)[0]).toContain('#5 ');
});

test('the strip carries the week and the footer the main keys', () => {
  const lines = screen(view());
  expect(lines[0]).toStartWith(' IGOR · demo');
  expect(lines[0]?.trimEnd()).toEndWith(
    'this week: shipped 1 · pushbacks 0 · retried 0 · stuck 1',
  );
  expect(lines.at(-1)).toStartWith(
    ' tab/⇧tab pane · j/k move · ⏎ open · a approve · s stop · ? keys',
  );
});

test('an empty pane says so', () => {
  const text = screen(
    view({
      cards: [],
    }),
  ).join('\n');
  for (const empty of [
    'Nothing needs you.',
    'Nothing working.',
    'The backlog is empty.',
    'Nothing finished yet.',
  ]) {
    expect(text).toContain(empty);
  }
});
