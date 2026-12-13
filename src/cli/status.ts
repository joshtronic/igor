import { itemState } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Tmux } from '../tmux/index.ts';
import {
  ensureWorkers,
  mendWindows,
  openWatch,
  setSummary,
} from '../tmux/index.ts';
import { changeWorkflow } from '../workflow/index.ts';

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

export function watchWindow(
  place: Place,
  store: Store,
  itemId: number,
): string {
  const { projectId, title } = itemState(store, changeWorkflow, itemId);
  const project = store.projects().find((p) => p.id === projectId)?.name;
  const window = openWatch(place.tmux, place.session, {
    itemId,
    command: `${place.igor('watch', String(itemId))}; read -r _`,
    cwd: process.cwd(),
    name: `${project ?? '?'} · #${itemId} ${title} (watch)`,
  });
  return window === undefined
    ? `#${itemId} is already being watched`
    : `watching #${itemId} in a new window`;
}
