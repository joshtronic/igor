import type { Line, Style } from './spans.ts';
import { fit, span } from './spans.ts';
import type { Pane, View } from './view.ts';
import { emptyPanes, inPane, paneTitles } from './view.ts';

export type Border = {
  bottom: [
    string,
    string,
  ];
  fill: string;
  side: string;
  style: Style;
  top: [
    string,
    string,
  ];
};

export const light: Border = {
  bottom: [
    '└',
    '┘',
  ],
  fill: '─',
  side: '│',
  style: 'grey',
  top: [
    '┌',
    '┐',
  ],
};

export const lit: Border = {
  bottom: [
    '┗',
    '┛',
  ],
  fill: '━',
  side: '┃',
  style: 'red',
  top: [
    '┏',
    '┓',
  ],
};

export function rule(
  ends: [
    string,
    string,
  ],
  title: string,
  width: number,
  titleStyle: Style = 'grey',
  border = light,
): Line {
  const [left, right] = ends;
  const head = title ? ` ${title} ` : '';
  const fill = border.fill.repeat(Math.max(0, width - head.length - 2));
  return [
    span(left, border.style),
    span(head, titleStyle),
    span(`${fill}${right}`, border.style),
  ];
}

export function titleOf(view: View, pane: Pane): string {
  return `${paneTitles[pane]} ${inPane(view, pane).length}`;
}

export function emptyLine(pane: Pane): Line[] {
  return [
    [
      span(`  ${emptyPanes[pane]}`, 'dim'),
    ],
  ];
}

export function scrolled(
  content: Line[],
  height: number,
  tall: number,
): Line[] {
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
  border = light,
): Line[] {
  const inner = height - 2;
  const side = span(border.side, border.style);
  const lines = content.slice(0, inner).map((l) =>
    isRule(l)
      ? l
      : [
          side,
          ...fit(l, width - 2),
          side,
        ],
  );
  while (lines.length < inner) {
    lines.push([
      side,
      span(' '.repeat(width - 2)),
      side,
    ]);
  }
  return [
    title,
    ...lines,
    rule(border.bottom, '', width, 'grey', border),
  ];
}
