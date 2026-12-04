import { IgorError } from '../errors/index.ts';
import type { ItemState } from '../item/index.ts';
import { createItem, itemState, move, retry } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Action } from './keys.ts';
import type { Card, Status, View } from './view.ts';

export type Source = {
  act: (action: Action) => string | undefined;
  reload: (view: View) => View;
  view: () => View;
};

const notes: Record<string, string> = {
  approve: 'Spec ready to approve',
  review: 'Ready for your review',
};

function age(from: string | undefined, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(from ?? '')) / 60000);
  if (!(minutes >= 1)) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function statusOf(item: ItemState): Status {
  if (item.stuck !== null) {
    return 'stuck';
  }
  if (item.step === 'done') {
    return 'done';
  }
  return item.with?.type === 'operator' ? 'waiting' : 'working';
}

function holder(actor: Actor | null): string {
  if (!actor) {
    return 'Done';
  }
  return actor.type === 'role'
    ? `with the ${actor.role}`
    : `with ${actor.type}`;
}

function details(item: ItemState): string[] {
  const artifacts = Object.entries(item.artifacts).flatMap(([name, value]) => [
    name,
    ...JSON.stringify(value, null, 2)
      .split('\n')
      .map((l) => `  ${l}`),
    '',
  ]);
  const open = item.openPushbacks.map(
    (p) => `  #${p.id} at ${p.step}: ${p.note}`,
  );
  return open.length > 0
    ? [
        ...artifacts,
        'Open pushbacks',
        ...open,
      ]
    : artifacts;
}

function tierOf(item: ItemState): string {
  const spec = item.artifacts.spec;
  const tier =
    typeof spec === 'object' && spec !== null && 'tier' in spec
      ? spec.tier
      : undefined;
  return typeof tier === 'string' ? tier : '?';
}

function cardOf(s: Store, w: Workflow, id: number, now: Date): Card {
  const item = itemState(s, w, id);
  const project = s.projects().find((p) => p.id === item.projectId);
  const status = statusOf(item);
  return {
    status,
    added: 0,
    detail: details(item),
    id: item.id,
    note: item.stuck ?? notes[item.step] ?? holder(item.with),
    project: project?.name ?? '?',
    removed: 0,
    since: age(
      s
        .events({
          itemId: id,
        })
        .at(-1)?.createdAt,
      now,
    ),
    step: item.step,
    steps: w.steps.map((x) => x.name),
    tier: tierOf(item),
    title: item.title,
  };
}

function attempt(run: () => string): string {
  try {
    return run();
  } catch (e) {
    if (e instanceof IgorError) {
      return e.message.replace(/^\[\w+\] /, '');
    }
    throw e;
  }
}

export function storeSource(
  s: Store,
  w: Workflow,
  now: () => Date = (): Date => new Date(),
  projectId?: number,
): Source {
  function cards(): Card[] {
    return s.items().map((i) => cardOf(s, w, i.id, now()));
  }
  const handlers: Record<Action['kind'], (a: Action) => string> = {
    approve: (a) =>
      attempt(() => {
        const id = 'itemId' in a ? a.itemId : 0;
        return `#${id} approved; now at ${move(s, w, id, 'approve').step}`;
      }),
    idea: (a) =>
      projectId === undefined
        ? 'run igor init in a repo to add ideas there'
        : `#${createItem(s, projectId, 'text' in a ? a.text : '')} added`,
    open: () => 'sessions open only in the real command center',
    push: () => 'TODO: pushing back lands with Task 9',
    quit: () => '',
    retry: (a) =>
      attempt(() => {
        const id = 'itemId' in a ? a.itemId : 0;
        retry(s, w, id, 'text' in a ? a.text : '');
        return `#${id} retried`;
      }),
  };
  return {
    act: (action): string => handlers[action.kind](action),
    reload: (view): View => ({
      ...view,
      cards: cards(),
    }),
    view: (): View => ({
      cards: cards(),
      cursor: 0,
      filter: '',
      frame: 0,
      instance: 'local',
      pane: 'now',
      stats: 'checks · rounds · tripwires: TODO',
    }),
  };
}
