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
      'brainstorm',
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
    step: 'brainstorm',
  }),
  card(3, 'done', {
    at: '2026-12-01T00:00:00.000Z',
  }),
  card(5, 'abandoned', {
    at: '2026-12-03T00:00:00.000Z',
  }),
];

function createView(over: Partial<View> = {}): View {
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

function screen(view: View, cols = 120, rows = 24): string[] {
  return render(view, cols, rows).map(plain);
}

function lineWith(lines: string[], text: string): number {
  return lines.findIndex((l) => l.includes(text));
}

test('from 100 columns the board shows four panes, two by two', () => {
  const lines = screen(createView());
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
    for (const line of screen(createView(), cols)) {
      expect(line).toHaveLength(cols);
    }
  }
});

test('each pane lists its cards in pipeline order', () => {
  const text = screen(createView()).join('\n');
  expect(text.indexOf('#7 ')).toBeLessThan(text.indexOf('#9 '));
  expect(text.indexOf('#14 ')).toBeLessThan(text.indexOf('#11 '));
  expect(text.indexOf('#5 ')).toBeLessThan(text.indexOf('#3 '));
});

test('a board card is two lines: id, step and age, then its title', () => {
  const lines = screen(createView());
  const at = lines.findIndex((l) => / · #15 +brainstorm +1h │/.test(l));
  expect(lines[at + 1]).toMatch(/│ {3}Title 15 +│/);
});

test('a card shows its note in needs you, or when it is selected', () => {
  const text = screen(createView()).join('\n');
  expect(text).toMatch(/│▌✗ #7 +gates +1h │/);
  expect(text).toMatch(/│▌ {2}gates failed: tests +│/);
  expect(text).toMatch(/│ {3}note for #9 +│/);
  const working = screen(
    createView({
      pane: 'working',
    }),
  ).join('\n');
  expect(working).toMatch(/│▌ {2}note for #14 +│/);
});

function marked(view: View): string[] {
  return screen(view).filter((l) => l.includes('▌'));
}

test('only the focused pane marks its selected card', () => {
  expect(marked(createView())).toHaveLength(2);
  expect(marked(createView())[0]).toContain('#7 ');
  const finished = createView({
    pane: 'finished',
  });
  expect(marked(finished)).toHaveLength(2);
  expect(marked(finished)[0]).toContain('#5 ');
});

test('the strip carries the week and the footer the main keys', () => {
  const lines = screen(createView());
  expect(lines[0]).toStartWith(' IGOR · demo');
  expect(lines[0]?.trimEnd()).toEndWith(
    'this week: shipped 1 · pushbacks 0 · retried 0 · stuck 1',
  );
  expect(lines.at(-1)).toStartWith(
    ' tab/⇧tab pane · j/k move · ⏎ open · n new · a approve · s stop · ? keys',
  );
});

test('the footer says whether the worker is up', () => {
  expect(screen(createView()).at(-1)?.trimEnd()).toEndWith('? keys');
  for (const [isWorkerUp, said] of [
    [
      true,
      'worker up',
    ],
    [
      false,
      'worker down',
    ],
  ] as const) {
    const footer = screen(
      createView({
        isWorkerUp,
      }),
    ).at(-1);
    expect(footer).toStartWith(' tab/⇧tab pane');
    expect(footer?.trimEnd()).toEndWith(said);
  }
});

test('an empty pane says so', () => {
  const text = screen(
    createView({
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

test('cards name their project once the board holds more than one', () => {
  const text = screen(
    createView({
      cards: [
        card(9, 'waiting'),
        card(4, 'waiting', {
          project: 'site',
        }),
      ],
    }),
  ).join('\n');
  expect(text).toMatch(/◆ #9 +acme\/api +review/);
  expect(text).toMatch(/◆ #4 +site {5}review/);
});

test('a long project name is cut to keep the column', () => {
  const text = screen(
    createView({
      cards: [
        card(9, 'waiting', {
          project: 'a-very-long-project-name',
        }),
        card(4, 'waiting', {
          project: 'site',
        }),
      ],
    }),
  ).join('\n');
  expect(text).toMatch(/◆ #9 +a-very-long- review/);
});

test('a long title is cut to fit its column', () => {
  const text = screen(
    createView({
      cards: [
        card(5, 'queued', {
          title: 'title '.repeat(20),
        }),
      ],
      pane: 'working',
    }),
  ).join('\n');
  expect(text).toMatch(/title t\w*… │/);
});
