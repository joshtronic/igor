import { box, emptyLine, rule, scrolled, titleOf } from './frame.ts';
import { boardLine } from './sidebar.ts';
import type { Line } from './spans.ts';
import type { Pane, View } from './view.ts';
import { inPane, projectColumn, selected } from './view.ts';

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
    isFocused ? 'accent' : 'grey',
  );
  return box(title, scrolled(content, height - 2, 1), width, height);
}

function side(left: Line[], right: Line[]): Line[] {
  return left.map((l, i) => [
    ...l,
    ...(right[i] ?? []),
  ]);
}

export function board(view: View, cols: number, height: number): Line[] {
  const top = Math.floor(height / 2);
  const left = Math.floor(cols / 2);
  return [
    ...side(
      paneBox(view, 'needs', left, top),
      paneBox(view, 'working', cols - left, top),
    ),
    ...side(
      paneBox(view, 'backlog', left, height - top),
      paneBox(view, 'finished', cols - left, height - top),
    ),
  ];
}
