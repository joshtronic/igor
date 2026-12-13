import type { Tmux } from '../tmux/index.ts';
import { mendWindows, setSummary } from '../tmux/index.ts';

export type Shown = {
  id: number;
  status: string;
};

export type Place = {
  igor: (...args: string[]) => string;
  session: string;
  stateDir: string;
  tmux: Tmux;
};

export function statusBar(place: Place, cards: Shown[]): void {
  function count(statuses: string[]): number {
    return cards.filter((c) => statuses.includes(c.status)).length;
  }
  const needs = count([
    'stuck',
    'waiting',
  ]);
  const working = count([
    'working',
    'checking',
  ]);
  setSummary(
    place.tmux,
    place.session,
    `needs you ${needs} · working ${working}`,
  );
  mendWindows(place.tmux, place.session, place.igor('sidebar'));
}
