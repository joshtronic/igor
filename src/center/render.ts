import {
  isForOperator,
  type Row,
  sections,
  type View,
  visibleRows,
} from './view.ts';

const reverse = '\x1b[7m';

const reset = '\x1b[0m';

const keys = [
  'tab section',
  '⏎ open',
  'a approve',
  'p push back',
  'r retry',
  '/ filter',
  'q quit',
].join(' · ');

function fit(text: string, cols: number): string {
  return text.slice(0, cols).padEnd(cols);
}

function strip(view: View): string {
  const needs = view.rows.filter(isForOperator).length;
  const running = view.rows.filter((r) => r.isRunning).length;
  const counts = `needs you ${needs} · running ${running}`;
  return ` IGOR · ${view.instance}   ${counts} · ${view.stats}`;
}

function tabs(view: View, cols: number): string {
  const counts: Record<string, string> = {
    inbox: ` ${view.rows.filter(isForOperator).length}`,
    running: ` ${view.rows.filter((r) => r.isRunning).length}`,
  };
  const labels = sections.map((s) => {
    const label = `${s[0]?.toUpperCase()}${s.slice(1)}${counts[s] ?? ''}`;
    return s === view.section ? `[${label}]` : label;
  });
  const left = ` ${labels.join('  ')}`;
  const right = view.filter ? `filter: ${view.filter} ` : '';
  return `${left}${right.padStart(cols - left.length)}`;
}

function itemLine(row: Row, list: Row[], isCursor: boolean): string {
  const projectWidth = Math.max(...list.map((r) => r.project.length));
  const idWidth = Math.max(...list.map((r) => `#${r.id}`.length));
  const stepWidth = Math.max(...list.map((r) => r.step.length));
  const running = row.isRunning ? '  running' : '';
  const stuck = row.isStuck ? '  ⚠ stuck' : '';
  const project = `[${row.project}]`.padEnd(projectWidth + 2);
  return [
    ` ${isCursor ? '▸' : ' '} ${project}`,
    `#${row.id}`.padStart(idWidth),
    row.step.padEnd(stepWidth),
    `tier: ${row.tier}${running}${stuck}`,
  ].join('  ');
}

function listBody(view: View, height: number, cols: number): string[] {
  if (view.section === 'score') {
    return ['   TODO: the score lands in a later plan.'];
  }
  const list = visibleRows(view);
  if (list.length === 0) {
    return ['   Nothing here.'];
  }
  const start = Math.max(0, view.cursor - height + 1);
  return list.slice(start, start + height).map((r, i) => {
    const line = itemLine(r, list, start + i === view.cursor);
    return start + i === view.cursor
      ? `${reverse}${fit(line, cols)}${reset}`
      : line;
  });
}

function detailBody(view: View): string[] {
  const row = view.rows.find((r) => r.id === view.detail);
  if (!row) {
    return [`   No item #${view.detail}.`];
  }
  return [
    ` [${row.project}] #${row.id}`,
    '',
    `   step: ${row.step}`,
    `   with: ${row.isWaitingOnOperator ? 'you' : 'an agent'}`,
    `   tier: ${row.tier}`,
    `   age: ${row.age}`,
    '',
    '   TODO: artifacts and pushbacks land with 4c.',
  ];
}

function footer(view: View): string {
  if (view.prompt) {
    return ` ${view.prompt.label}: ${view.prompt.text}`;
  }
  if (view.message) {
    return ` ${view.message}`;
  }
  return view.detail === undefined ? ` ${keys}` : ' q back';
}

export function render(view: View, cols: number, rows: number): string[] {
  const height = rows - 6;
  const body =
    view.detail === undefined ? listBody(view, height, cols) : detailBody(view);
  const rule = '─'.repeat(cols);
  const lines = [strip(view), rule, tabs(view, cols), rule];
  for (let i = 0; i < height; i += 1) {
    lines.push(body[i] ?? '');
  }
  lines.push(rule, footer(view));
  return lines.map((l) => (l.startsWith(reverse) ? l : fit(l, cols)));
}
