import { expect, test } from 'bun:test';
import { keyHelp, render } from './render.ts';
import { plain } from './spans.ts';
import type { Card, View } from './view.ts';

const steps = [
  'brainstorm',
  'approve',
  'build',
  'gates',
  'proof',
  'review',
  'ship',
];

function card(id: number, over: Partial<Card> = {}): Card {
  return {
    id,
    steps,
    at: '2026-12-01T00:00:00.000Z',
    note: `note for #${id}`,
    project: 'acme/api',
    since: '1h',
    status: 'waiting',
    step: 'review',
    tier: 'low',
    title: `Title ${id}`,
    ...over,
  };
}

function createView(over: Partial<View> = {}): View {
  return {
    cards: [
      card(9),
      card(7, {
        status: 'stuck',
        step: 'gates',
      }),
      card(14, {
        status: 'working',
        step: 'build',
      }),
      card(15, {
        status: 'queued',
        step: 'brainstorm',
      }),
      card(3, {
        status: 'done',
        step: 'ship',
      }),
    ],
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'needs',
    stats: '',
    ...over,
  };
}

function screen(view: View, cols = 60, rows = 40): string[] {
  return render(view, cols, rows).map(plain);
}

test('every stacked line is exactly the screen width', () => {
  for (const cols of [
    40,
    99,
  ]) {
    for (const line of screen(createView(), cols)) {
      expect(line).toHaveLength(cols);
    }
  }
});

function stackOrder(view: View, marks: string[]): number[] {
  const text = screen(view).join('\n');
  return marks.map((t) => text.indexOf(t));
}

test('below 100 columns the sections stack in board order', () => {
  const overview = stackOrder(createView(), [
    '┌ Needs you 2 ',
    '#7 ',
    '#9 ',
    '├ Backlog 0 ',
    '├ Working 2 ',
    '#14 ',
    '#15 ',
  ]);
  const finished = stackOrder(
    createView({
      pane: 'finished',
    }),
    [
      '┌ Shelved 0 ',
      '├ Finished 1 ',
      '#3 ',
    ],
  );
  for (const order of [
    overview,
    finished,
  ]) {
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  }
});

test('a card shows status, project, age, step squares, tier and note', () => {
  const text = screen(createView()).join('\n');
  expect(text).toMatch(/✗ #7 +acme\/api +1h/);
  expect(text).toMatch(/■■■✕□□□ gates +low/);
  expect(text).toContain('note for #7');
});

test('the selected card is marked with a bar on each of its lines', () => {
  const lines = screen(createView()).filter((l) => l.startsWith('│▌'));
  expect(lines).toHaveLength(3);
  expect(lines[0]).toContain('#7 ');
});

test('a working card spins with the frame, a queued one waits', () => {
  expect(screen(createView()).join('\n')).toContain('⠋ #14');
  expect(
    screen(
      createView({
        frame: 1,
      }),
    ).join('\n'),
  ).toContain('⠙ #14');
  expect(screen(createView()).join('\n')).toContain('· #15');
});

test('an empty section says so', () => {
  const cards = [
    card(14, {
      status: 'working',
    }),
  ];
  expect(
    screen(
      createView({
        cards,
      }),
    ).join('\n'),
  ).toContain('All clear.');
});

test('a long list scrolls to keep the selected card in view', () => {
  const cards = Array.from(
    {
      length: 20,
    },
    (_, i) => card(i + 1),
  );
  const text = screen(
    createView({
      cards,
      cursor: 15,
    }),
    60,
    30,
  ).join('\n');
  expect(text).toMatch(/│▌◆ #16 /);
});

test('the key line, or a prompt or message in its place', () => {
  expect(screen(createView()).at(-1)).toStartWith(' f finished · ? keys');
  const prompt = {
    label: 'push back',
    text: 'too big',
  };
  expect(
    screen(
      createView({
        prompt,
      }),
    ).at(-1),
  ).toStartWith(' push back: too big');
  const question = {
    label: 'Delete the branch? (y/N)',
    stage: 'delete' as const,
    text: '',
  };
  expect(
    screen(
      createView({
        prompt: question,
      }),
    ).at(-1),
  ).toStartWith(' Delete the branch? (y/N) ');
  expect(
    screen(
      createView({
        message: 'TODO: soon',
      }),
    ).at(-1),
  ).toStartWith(' TODO: soon');
});

test('the key list has every key', () => {
  expect(keyHelp).toContain('tab/⇧tab pane');
  expect(keyHelp).toContain('n new brainstorm');
  expect(keyHelp).toContain('s stop');
  expect(keyHelp).toContain('g go');
  expect(keyHelp).toContain('f finished and shelved');
});
