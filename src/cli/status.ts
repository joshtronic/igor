import type { Store } from '../store/index.ts';
import type { Tmux } from '../tmux/index.ts';
import { ensureWorkers, mendWindows, setSummary } from '../tmux/index.ts';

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

export function openWorkers(place: Place, store: Store): void {
  ensureWorkers(
    place.tmux,
    place.session,
    store.projects().map((x) => ({
      command: place.igor('work', '--project', x.name),
      cwd: x.path,
      name: x.name,
    })),
  );
}

export function statusBar(place: Place, store: Store, cards: Shown[]): void {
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
  openWorkers(place, store);
  mendWindows(place.tmux, place.session, place.igor('sidebar'));
}
