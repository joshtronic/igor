import { choices, pickerKeys } from './brainstorm.ts';
import { footer } from './footer.ts';
import { boardLine, cardLines } from './sidebar.ts';
import type { Line } from './spans.ts';
import { fit, span, spread } from './spans.ts';
import type { Pane, View } from './view.ts';
import {
  emptyPanes,
  inPane,
  panes,
  paneTitles,
  projectColumn,
  selected,
} from './view.ts';

export const keyHelp = [
  'j/k move',
  '1-9 jump',
  'tab/⇧tab pane',
  '⏎ open',
  'n new brainstorm',
  'a approve',
  'g go',
  'p push back',
  'r retry',
  's stop',
  '/ filter',
  '? keys',
  'q quit',
];

const boardKeys =
  'tab/⇧tab pane · j/k move · ⏎ open · n new · a approve · s stop';

const boardWidth = 100;

function strip(view: View, cols: number): Line {
  const filter = view.filter ? `filter: ${view.filter} · ` : '';
  return spread(
    [
      span(' IGOR', 'accent'),
      span(` · ${view.instance}`),
    ],
    [
      span(`${filter}${view.stats} `, 'dim'),
    ],
    cols,
  );
}

function rule(
  ends: [
    string,
    string,
  ],
  title: string,
  width: number,
  isFocused = false,
): Line {
  const [left, right] = ends;
  const head = title ? ` ${title} ` : '';
  const fill = '─'.repeat(Math.max(0, width - head.length - 2));
  return [
    span(left, 'grey'),
    span(head, isFocused ? 'accent' : 'grey'),
    span(`${fill}${right}`, 'grey'),
  ];
}

function titleOf(view: View, pane: Pane): string {
  return `${paneTitles[pane]} ${inPane(view, pane).length}`;
}

function emptyLine(pane: Pane): Line[] {
  return [
    [
      span(`  ${emptyPanes[pane]}`, 'dim'),
    ],
  ];
}

function stackedSection(view: View, pane: Pane, width: number): Line[] {
  const cards = inPane(view, pane);
  if (cards.length === 0) {
    return emptyLine(pane);
  }
  const chosen = view.pane === pane ? selected(view) : undefined;
  return cards.flatMap((c, i) => [
    ...cardLines(c, c === chosen, view.frame, width),
    ...(i < cards.length - 1
      ? [
          [],
        ]
      : []),
  ]);
}

function stackedContent(view: View, width: number): Line[] {
  return panes.flatMap((pane, i) => [
    ...(i === 0
      ? []
      : [
          [],
          rule(
            [
              '├',
              '┤',
            ],
            titleOf(view, pane),
            width + 2,
          ),
        ]),
    ...stackedSection(view, pane, width),
  ]);
}

function scrolled(content: Line[], height: number, tall: number): Line[] {
  const at = content.findIndex((l) => l.some((s) => s.text === '▌'));
  const end = at < 0 ? 0 : at + tall;
  const start = Math.max(0, end - height);
  return content.slice(start, start + height);
}

function isRule(line: Line): boolean {
  return line[0]?.text === '├';
}

export function box(
  title: Line,
  content: Line[],
  width: number,
  height: number,
): Line[] {
  const inner = height - 2;
  const lines = content.slice(0, inner).map((l) =>
    isRule(l)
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
    title,
    ...lines,
    rule(
      [
        '└',
        '┘',
      ],
      '',
      width,
    ),
  ];
}

function paneBox(
  view: View,
  pane: Pane,
  width: number,
  height: number,
): Line[] {
  const cards = inPane(view, pane);
  const isFocused = view.pane === pane;
  const chosen = isFocused ? selected(view) : undefined;
  const content =
    cards.length === 0
      ? emptyLine(pane)
      : cards.map((c) =>
          boardLine(
            c,
            c === chosen,
            view.frame,
            width - 2,
            projectColumn(view),
          ),
        );
  const title = rule(
    [
      '┌',
      '┐',
    ],
    titleOf(view, pane),
    width,
    isFocused,
  );
  return box(title, scrolled(content, height - 2, 1), width, height);
}

function side(left: Line[], right: Line[]): Line[] {
  return left.map((l, i) => [
    ...l,
    ...(right[i] ?? []),
  ]);
}

function board(view: View, cols: number, rows: number): Line[] {
  const grid = rows - 2;
  const top = Math.floor(grid / 2);
  const left = Math.floor(cols / 2);
  return [
    strip(view, cols),
    ...side(
      paneBox(view, 'needs', left, top),
      paneBox(view, 'working', cols - left, top),
    ),
    ...side(
      paneBox(view, 'backlog', left, grid - top),
      paneBox(view, 'finished', cols - left, grid - top),
    ),
  ];
}

function stacked(view: View, cols: number, rows: number): Line[] {
  const height = rows - 1;
  const content = scrolled(stackedContent(view, cols - 2), height - 2, 3);
  const title = rule(
    [
      '┌',
      '┐',
    ],
    titleOf(view, 'needs'),
    cols,
  );
  return box(title, content, cols, height);
}

function picker(view: View, cols: number, rows: number): Line[] {
  const at = view.picker?.cursor;
  const content = choices(view).map((c, i) => [
    i === at ? span('▌', 'accent') : span(' '),
    span(`${String(i + 1).padStart(2)}  ${c.name}`, i === at ? 'bold' : 'dim'),
  ]);
  const title = rule(
    [
      '┌',
      '┐',
    ],
    'Brainstorm in',
    cols,
    true,
  );
  return [
    ...box(title, scrolled(content, rows - 3, 1), cols, rows - 1),
    footer(view, pickerKeys(view), cols),
  ];
}

function screen(view: View, cols: number, rows: number): Line[] {
  if (view.picker) {
    return picker(view, cols, rows);
  }
  const isBoard = cols >= boardWidth;
  const body = isBoard ? board(view, cols, rows) : stacked(view, cols, rows);
  const keys = isBoard ? `${boardKeys} · ? keys` : '? keys';
  return [
    ...body,
    footer(view, keys, cols),
  ];
}

export function render(view: View, cols: number, rows: number): Line[] {
  return screen(view, cols, rows).map((l) => fit(l, cols));
}
