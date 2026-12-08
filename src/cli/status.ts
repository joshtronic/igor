import type { Store } from '../store/index.ts';
import type { Tmux } from '../tmux/index.ts';
import { ensureWorkers, setSummary, stampWindows } from '../tmux/index.ts';

export type Shown = {
  id: number;
  status: string;
  step: string;
};

export type Place = {
  igor: (...args: string[]) => string;
  session: string;
  stateDir: string;
  t: Tmux;
};

export function openWorkers(p: Place, s: Store): void {
  ensureWorkers(
    p.t,
    p.session,
    s.projects().map((x) => ({
      command: p.igor('work', '--project', x.name),
      cwd: x.path,
      name: x.name,
    })),
  );
}

export function statusBar(p: Place, s: Store, cards: Shown[]): void {
  stampWindows(
    p.t,
    p.session,
    Object.fromEntries(
      cards.map((c) => [
        c.id,
        c.status === 'stuck' ? 'stuck' : c.step,
      ]),
    ),
  );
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
  setSummary(p.t, p.session, `needs you ${needs} · working ${working}`);
  openWorkers(p, s);
}
