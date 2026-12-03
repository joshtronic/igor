import { expect, test } from 'bun:test';
import { render } from './render.ts';
import type { Row, View } from './view.ts';

function row(id: number, over: Partial<Row> = {}): Row {
  return {
    id,
    age: '2h',
    isRunning: false,
    isStuck: false,
    isWaitingOnOperator: true,
    project: 'owner/repo',
    step: 'shape',
    tier: 'low',
    ...over,
  };
}

function view(over: Partial<View> = {}): View {
  return {
    cursor: 0,
    filter: '',
    instance: 'demo',
    rows: [row(12), row(9, { isRunning: true, isWaitingOnOperator: false })],
    section: 'all',
    stats: 'checks +14 · tripwires 0',
    ...over,
  };
}

const reverse = '\x1b[7m';

test('80x24 puts the strip first and the keys last', () => {
  const lines = render(view(), 80, 24);
  expect(lines).toHaveLength(24);
  expect(lines[0]?.trimEnd()).toBe(
    ' IGOR · demo   needs you 1 · running 1 · checks +14 · tripwires 0',
  );
  expect(lines[23]?.trimEnd()).toBe(
    ' tab section · ⏎ open · a approve · p push back · r retry'
      + ' · / filter · q quit',
  );
});

test('the tabs count the inbox and running, and mark the section', () => {
  const lines = render(view({ section: 'inbox' }), 80, 24);
  expect(lines[2]?.trimEnd()).toBe(' [Inbox 1]  Running 1  All  Score');
});

test('the filter shows at the right of the tabs', () => {
  const tabs = render(view({ filter: 'bot' }), 60, 24)[2] ?? '';
  expect(tabs).toHaveLength(60);
  expect(tabs).toEndWith('filter: bot ');
});

test('items list project, id, step and tier, cursor reversed', () => {
  const lines = render(view(), 80, 24);
  expect(lines[4]).toStartWith(`${reverse} ▸ [owner/repo]  #12  shape`);
  expect(lines[4]).toContain('tier: low');
  expect(lines[5]).toStartWith('   [owner/repo]   #9  shape');
  expect(lines[5]).toContain('running');
});

test('a stuck item is marked', () => {
  const stuck = view({ rows: [row(3, { isStuck: true })] });
  expect(render(stuck, 80, 24)[4]).toContain('⚠ stuck');
});

test('a long list scrolls to keep the cursor visible', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(i + 1));
  const lines = render(view({ rows, cursor: 30 }), 80, 24);
  const cursorLine = lines.find((l) => l.startsWith(reverse)) ?? '';
  expect(cursorLine).toContain('#31');
  expect(lines.indexOf(cursorLine)).toBe(21);
});

test('at 40 columns lines are cut, never wrapped', () => {
  const lines = render(view(), 40, 24);
  expect(lines).toHaveLength(24);
  for (const line of lines) {
    expect(line.replace(reverse, '').replace('\x1b[0m', '').length).toBe(40);
  }
});

test('the inbox shows only items waiting on the operator or stuck', () => {
  const rows = [
    row(1),
    row(2, { isWaitingOnOperator: false }),
    row(3, {
      isStuck: true,
      isWaitingOnOperator: false,
    }),
  ];
  const lines = render(view({ rows, section: 'inbox' }), 80, 24);
  const listed = lines.slice(4, 22).join('\n');
  expect(listed).toContain('#1 ');
  expect(listed).not.toContain('#2 ');
  expect(listed).toContain('#3 ');
});

test('an empty section says so', () => {
  const lines = render(view({ rows: [], section: 'inbox' }), 80, 24);
  expect(lines[4]?.trimEnd()).toBe('   Nothing here.');
});

test('the score section is a placeholder for now', () => {
  expect(render(view({ section: 'score' }), 80, 24)[4]?.trimEnd()).toBe(
    '   TODO: the score lands in a later plan.',
  );
});

test('a prompt or a message replaces the key line', () => {
  const prompt = { label: 'push back', text: 'too big' };
  expect(render(view({ prompt }), 80, 24)[23]).toStartWith(
    ' push back: too big',
  );
  expect(render(view({ message: 'TODO: soon' }), 80, 24)[23]).toStartWith(
    ' TODO: soon',
  );
});

test('an open item shows its details and a back key', () => {
  const lines = render(view({ detail: 12 }), 80, 24);
  expect(lines[4]?.trimEnd()).toBe(' [owner/repo] #12');
  expect(lines.join('\n')).toContain('step: shape');
  expect(lines[23]).toStartWith(' q back');
});

test('the running section shows only items an agent is working on', () => {
  const listed = render(view({ section: 'running' }), 80, 24)
    .slice(4, 22)
    .join('\n');
  expect(listed).toContain('#9 ');
  expect(listed).not.toContain('#12 ');
});
