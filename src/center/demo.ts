import { IgorError } from '../errors/index.ts';
import data from './demo.json';
import type { Source } from './store-source.ts';
import type { Status, View } from './view.ts';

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
  'abandoned',
  'checking',
  'done',
  'queued',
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
    pane: 'needs',
    stats: 'this week: shipped 2 · pushbacks 1 · retried 0 · stuck 1',
  };
}

export function tick(view: View): View {
  return {
    ...view,
    frame: view.frame + 1,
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
