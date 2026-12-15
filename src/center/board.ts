import type { Border } from './frame.ts';
import {
  box,
  emptyLine,
  light,
  lit,
  rule,
  scrolled,
  titleOf,
} from './frame.ts';
import { boardCard } from './sidebar.ts';
import type { Line } from './spans.ts';
import type { Pane, View } from './view.ts';
import { boardOf, inPane, projectColumn, selected } from './view.ts';

const needsShare = 4;

const needsFloor = 30;

function isLit(view: View, pane: Pane): boolean {
  return pane === 'needs' && inPane(view, pane).length > 0;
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
      : cards.flatMap((c) =>
          boardCard(c, {
            frame: view.frame,
            isNoted: c === chosen || pane === 'needs',
            isSelected: c === chosen,
            projectWidth: projectColumn(view),
            width: width - 2,
          }),
        );
  const border: Border = isLit(view, pane) ? lit : light;
  const lighted = border === lit ? 'red' : 'grey';
  const title = rule(
    border.top,
    titleOf(view, pane),
    width,
    isFocused ? 'accent' : lighted,
    border,
  );
  return box(title, scrolled(content, height - 2, 2), width, height, border);
}

function widths(panes: Pane[], cols: number): number[] {
  if (panes[0] !== 'needs') {
    const each = Math.floor(cols / panes.length);
    return panes.map((_, i) =>
      i === panes.length - 1 ? cols - each * i : each,
    );
  }
  const needs = Math.max(Math.floor(cols / needsShare), needsFloor);
  const rest = Math.floor((cols - needs) / 2);
  return [
    needs,
    rest,
    cols - needs - rest,
  ];
}

export function board(view: View, cols: number, height: number): Line[] {
  const panes = boardOf(view.pane);
  const sizes = widths(panes, cols);
  const columns = panes.map((pane, i) =>
    paneBox(view, pane, sizes[i] ?? 0, height),
  );
  return (columns[0] ?? []).map((_, row) =>
    columns.flatMap((column) => column[row] ?? []),
  );
}
