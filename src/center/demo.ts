import { IgorError } from '../errors/index.ts';
import data from './demo.json';
import type { Source } from './store-source.ts';
import type { Card, Status, View } from './view.ts';

const every = 12;

const steps = [
  'shape',
  'approve',
  'build',
  'gates',
  'proof',
  'pr',
  'review',
  'ship',
];

const statuses: Status[] = [
  'done',
  'stuck',
  'waiting',
  'working',
];

export function statusOf(text: string): Status {
  const found = statuses.find((s) => s === text);
  if (!found) {
    throw new IgorError('center', `demo card has an unknown status ${text}`);
  }
  return found;
}

export function demoView(): View {
  return {
    cards: data.cards.map((c) => ({
      ...c,
      steps,
      status: statusOf(c.status),
    })),
    cursor: 0,
    filter: '',
    frame: 0,
    instance: 'demo',
    pane: 'now',
    stats: 'checks +14 · rounds 1.3↓ · tripwires 0',
  };
}

function grow(card: Card, frame: number): Card {
  const scripts: Record<string, string[] | undefined> = data.scripts;
  const script = scripts[String(card.id)] ?? [];
  if (card.status !== 'working' || script.length === 0) {
    return card;
  }
  const line = script[(frame / every - 1) % script.length] ?? '';
  return {
    ...card,
    detail: [
      ...card.detail,
      line,
    ].slice(-40),
  };
}

export function tick(view: View): View {
  const frame = view.frame + 1;
  if (frame % every !== 0) {
    return {
      ...view,
      frame,
    };
  }
  return {
    ...view,
    frame,
    cards: view.cards.map((c) => grow(c, frame)),
  };
}

const later: Record<string, string> = {
  approve: 'approving uses a real store: run igor',
  open: 'sessions open here once the session spike lands',
  push: 'pushing back lands with Task 9',
  retry: 'retrying uses a real store: run igor',
};

export function demoSource(): Source {
  return {
    act: (action): string =>
      action.kind === 'quit' ? '' : `TODO: ${later[action.kind]}`,
    reload: (view): View => view,
    view: demoView,
  };
}
