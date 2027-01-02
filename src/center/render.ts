import { board } from './board.ts';
import { choices, pickerKeys } from './brainstorm.ts';
import { footer } from './footer.ts';
import { box, emptyLine, rule, scrolled, titleOf } from './frame.ts';
import { cardLines } from './sidebar.ts';
import type { Line } from './spans.ts';
import { fit, span, spread } from './spans.ts';
import type { Pane, View } from './view.ts';
import { boardOf, inPane, selected } from './view.ts';

export const keyHelp = [
  'j/k move',
  '1-9 jump',
  'tab/⇧tab pane',
  'f finished and shelved',
  '⏎ open',
  'n new brainstorm',
  'a approve',
  'm merge',
  'g go',
  'p push back',
  'r retry',
  's stop',
  '/ filter',
  '? keys',
  'q quit',
];

const boardKeys =
  'tab/⇧tab pane · j/k move · ⏎ open · n new · a approve · m merge · s stop';

function flipKey(view: View): string {
  return boardOf(view.pane).includes('needs') ? 'f finished' : 'f board';
}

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
  return boardOf(view.pane).flatMap((pane, i) => [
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

function stacked(view: View, cols: number, rows: number): Line[] {
  const height = rows - 1;
  const content = scrolled(stackedContent(view, cols - 2), height - 2, 3);
  const title = rule(
    [
      '┌',
      '┐',
    ],
    titleOf(view, boardOf(view.pane)[0] ?? view.pane),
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
    'accent',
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
  const body = isBoard
    ? [
        strip(view, cols),
        ...board(view, cols, rows - 2),
      ]
    : stacked(view, cols, rows);
  const keys = isBoard
    ? `${boardKeys} · ${flipKey(view)} · ? keys`
    : `${flipKey(view)} · ? keys`;
  return [
    ...body,
    footer(view, keys, cols),
  ];
}

export function render(view: View, cols: number, rows: number): Line[] {
  return screen(view, cols, rows).map((l) => fit(l, cols));
}
