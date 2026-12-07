import { mainLines, mainTitle } from './main-pane.ts';
import { cardLines } from './sidebar.ts';
import type { Line } from './spans.ts';
import { fit, span, spread } from './spans.ts';
import type { Card, View } from './view.ts';
import { finished, inbox, running, selected } from './view.ts';

export const keyHelp = [
  'j/k move',
  '1-9 jump',
  'tab now/done/score',
  '⏎ open',
  'n new idea',
  'a approve',
  'p push back',
  'r retry',
  's stop',
  '/ filter',
  '? keys',
  'q quit',
];

function strip(view: View, cols: number): Line {
  const waiting = `needs you ${inbox(view).length}`;
  const counts = `${waiting} · running ${running(view).length}`;
  const right = view.filter ? `filter: ${view.filter} · ` : '';
  return spread(
    [
      span(' IGOR', 'accent'),
      span(` · ${view.instance}`),
    ],
    [
      span(`${right}${counts} · ${view.stats} `, 'dim'),
    ],
    cols,
  );
}

function rule(left: string, title: string, right: string, width: number): Line {
  const head = title ? `${left} ${title} ` : left;
  return [
    span(
      `${head}${'─'.repeat(Math.max(0, width - head.length - 1))}${right}`,
      'grey',
    ),
  ];
}

function cardBlock(
  cards: Card[],
  view: View,
  width: number,
  empty: string,
): Line[] {
  if (cards.length === 0) {
    return [
      [
        span(`  ${empty}`, 'dim'),
      ],
    ];
  }
  const chosen = selected(view);
  return cards.flatMap((c, i) => [
    ...cardLines(c, c === chosen, view.frame, width),
    ...(i < cards.length - 1
      ? [
          [],
        ]
      : []),
  ]);
}

function sideContent(view: View, width: number): Line[] {
  if (view.pane === 'score') {
    return [
      [
        span('  TODO', 'dim'),
      ],
    ];
  }
  if (view.pane === 'done') {
    return cardBlock(finished(view), view, width, 'Nothing done yet.');
  }
  return [
    ...cardBlock(inbox(view), view, width, 'Nothing needs you.'),
    [],
    rule('├', `Running ${running(view).length}`, '┤', width + 2),
    ...cardBlock(running(view), view, width, 'Nothing running.'),
  ];
}

function sideTitle(view: View): string {
  if (view.pane === 'now') {
    return `Inbox ${inbox(view).length}`;
  }
  return view.pane === 'done' ? `Done ${finished(view).length}` : 'Score';
}

function scrolled(view: View, content: Line[], height: number): Line[] {
  const chosen = selected(view);
  const at = content.findIndex((l) => l.some((s) => s.text === '▌'));
  const end = at < 0 || !chosen ? 0 : at + 3;
  const start = Math.max(0, end - height);
  return content.slice(start, start + height);
}

export function box(
  title: string,
  content: Line[],
  width: number,
  height: number,
): Line[] {
  const inner = height - 2;
  const lines = content.slice(0, inner).map((l) =>
    l.length === 1 && l[0]?.text.startsWith('├')
      ? l
      : [
          span('│', 'grey'),
          ...fit(l, width - 2),
          span('│', 'grey'),
        ],
  );
  while (lines.length < inner) {
    lines.push([
      span('│', 'grey'),
      span(' '.repeat(width - 2)),
      span('│', 'grey'),
    ]);
  }
  return [
    rule('┌', title, '┐', width),
    ...lines,
    rule('└', '', '┘', width),
  ];
}

function mainBox(view: View, width: number, height: number): Line[] {
  if (view.pane === 'score') {
    const todo = [
      span(' TODO: the score lands in a later plan.', 'dim'),
    ];
    return box(
      'Score',
      [
        todo,
      ],
      width,
      height,
    );
  }
  const card = selected(view);
  return box(mainTitle(card), mainLines(card, height - 2), width, height);
}

function isQuestion(view: View): boolean {
  return [
    'stop',
    'delete',
  ].includes(view.prompt?.stage ?? '');
}

function footer(view: View): Line {
  if (view.prompt) {
    return [
      span(
        isQuestion(view)
          ? ` ${view.prompt.label} ${view.prompt.text}`
          : ` ${view.prompt.label}: ${view.prompt.text}`,
      ),
    ];
  }
  return [
    span(` ${view.message ?? '? keys'}`, view.message ? 'yellow' : 'dim'),
  ];
}

export function render(view: View, cols: number, rows: number): Line[] {
  const isWide = cols >= 72;
  const height = isWide ? rows - 2 : rows - 1;
  const sideWidth = isWide ? Math.min(40, Math.floor(cols * 0.38)) : cols;
  const content = scrolled(view, sideContent(view, sideWidth - 2), height - 2);
  const side = box(sideTitle(view), content, sideWidth, height);
  const main = isWide ? mainBox(view, cols - sideWidth, height) : [];
  const body = side.map((l, i) => [
    ...l,
    ...(main[i] ?? []),
  ]);
  return [
    ...(isWide
      ? [
          strip(view, cols),
        ]
      : []),
    ...body,
    footer(view),
  ].map((l) => fit(l, cols));
}
