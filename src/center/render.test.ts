import { expect, test } from 'bun:test';
import { keyHelp, render } from './render.ts';
import { plain } from './spans.ts';
import type { Card, View } from './view.ts';

const steps = [
  'shape',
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
    added: 10,
    detail: [
      `detail of #${id}`,
    ],
    note: `note for #${id}`,
    project: 'acme/api',
    removed: 2,
    since: '1h',
    status: 'waiting',
    step: 'review',
    tier: 'low',
    title: `Title ${id}`,
    ...over,
  };
}

function view(over: Partial<View> = {}): View {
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
      card(3, {
        status: 'done',
        step: 'ship',
      }),
    ],
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'now',
    stats: 'checks +14',
    ...over,
  };
}

function screen(v: View, cols = 100, rows = 30): string[] {
  return render(v, cols, rows).map(plain);
}

test('every line is exactly the screen width', () => {
  for (const cols of [
    100,
    60,
  ]) {
    for (const line of screen(view(), cols)) {
      expect(line).toHaveLength(cols);
    }
  }
});

test('the strip names the instance and counts on the right', () => {
  const [strip = ''] = screen(view());
  expect(strip).toStartWith(' IGOR · demo');
  expect(strip.trimEnd()).toEndWith('needs you 2 · running 1 · checks +14');
});

test('the inbox lists stuck first, then running under its own heading', () => {
  const text = screen(view()).join('\n');
  expect(text).toContain('┌ Inbox 2 ');
  expect(text.indexOf('#7 ')).toBeLessThan(text.indexOf('#9 '));
  expect(text).toContain('├ Running 1 ');
  expect(text.indexOf('Running 1')).toBeLessThan(text.indexOf('#14 '));
  expect(text).not.toContain('#3 ');
});

test('a card shows status, project, age, step squares, tier and note', () => {
  const text = screen(view()).join('\n');
  expect(text).toMatch(/✗ #7 +acme\/api +1h/);
  expect(text).toMatch(/■■■✕□□□ gates +low/);
  expect(text).toContain('note for #7');
});

test('the selected card is marked with a bar on each of its lines', () => {
  const lines = screen(view()).filter((l) => l.startsWith('│▌'));
  expect(lines).toHaveLength(3);
  expect(lines[0]).toContain('#7 ');
});

test('a working card spins with the frame', () => {
  expect(screen(view()).join('\n')).toContain('⠋ #14');
  expect(
    screen(
      view({
        frame: 1,
      }),
    ).join('\n'),
  ).toContain('⠙ #14');
});

test('the main pane shows the selected item, its track and details', () => {
  const text = screen(view()).join('\n');
  expect(text).toContain('┌ #7 Title 7 ');
  expect(text).toContain('acme/api · gates · tier low · +10 −2 · 1h');
  expect(text).toContain('shape ✓  approve ✓  build ✓  gates ✕  proof ·');
  expect(text).toContain('detail of #7');
});

test('below 72 columns the main pane is hidden', () => {
  const text = screen(view(), 60).join('\n');
  expect(text).not.toContain('detail of #7');
  expect(text).toContain('#7 ');
});

test('done and score are their own panes', () => {
  expect(
    screen(
      view({
        pane: 'done',
      }),
    ).join('\n'),
  ).toContain('┌ Done 1 ');
  expect(
    screen(
      view({
        pane: 'score',
      }),
    ).join('\n'),
  ).toContain('TODO: the score lands in a later plan.');
});

test('an empty inbox says so', () => {
  const cards = [
    card(14, {
      status: 'working',
    }),
  ];
  expect(
    screen(
      view({
        cards,
      }),
    ).join('\n'),
  ).toContain('Nothing needs you.');
});

test('a long list scrolls to keep the selected card in view', () => {
  const cards = Array.from(
    {
      length: 20,
    },
    (_, i) => card(i + 1),
  );
  const text = screen(
    view({
      cards,
      cursor: 15,
    }),
  ).join('\n');
  expect(text).toMatch(/│▌◆ #16 /);
});

test('the key line, or a prompt or message in its place', () => {
  expect(screen(view()).at(-1)).toStartWith(' ? keys');
  const prompt = {
    label: 'push back',
    text: 'too big',
  };
  expect(
    screen(
      view({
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
      view({
        prompt: question,
      }),
    ).at(-1),
  ).toStartWith(' Delete the branch? (y/N) ');
  expect(
    screen(
      view({
        message: 'TODO: soon',
      }),
    ).at(-1),
  ).toStartWith(' TODO: soon');
});

test('the main pane ends with the keys for that item', () => {
  const text = screen(
    view({
      cursor: 1,
    }),
  ).join('\n');
  expect(text).toContain('a approve · p push back · s stop · ⏎ open session');
});

test('the footer points to the key list, which has every key', () => {
  expect(screen(view({})).at(-1)).toContain('? keys');
  expect(keyHelp).toContain('n new idea');
  expect(keyHelp).toContain('s stop');
});
