import { IgorError } from '../errors/index.ts';
import type { ItemState } from '../item/index.ts';
import { createItem, itemState, move, retry } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Action } from './keys.ts';
import { keyHelp } from './render.ts';
import type { Card, Status, View } from './view.ts';
import { listed } from './view.ts';

export type Source = {
  act: (action: Action) => string | undefined;
  reload: (view: View) => View;
  view: () => View;
  select?: (itemId: number) => void;
};

const notes: Record<string, string> = {
  approve: 'Spec ready to approve',
  pr: 'Igor is opening the PR',
  review: 'Ready for your review',
  ship: 'Igor is merging the PR',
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
  if (item.abandoned !== null) {
    return 'abandoned';
  }
  if (item.stuck !== null) {
    return 'stuck';
  }
  if (item.step === 'done') {
    return 'done';
  }
  return item.with?.type === 'operator' ? 'waiting' : 'working';
}

const doing: Record<string, string> = {
  build: 'building',
  shape: 'shaping',
};

function holder(actor: Actor | null, step: string): string {
  if (!actor) {
    return 'Done';
  }
  return actor.type === 'igor'
    ? `Igor is ${doing[step] ?? `on ${step}`}`
    : `with ${actor.type}`;
}

function bouncedNote(item: ItemState): string | undefined {
  if (!item.bounced) {
    return undefined;
  }
  const lines = item.bounced.reason.split('\n').filter((l) => l.trim());
  return `${item.bounced.step} failed: ${lines.at(-1) ?? ''}`;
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

function waitNote(s: Store, item: ItemState): string | undefined {
  const last = s
    .events({
      itemId: item.id,
    })
    .findLast((e) => e.type === 'run.recorded');
  const data = isRecord(last?.data) ? last.data : {};
  const result = isRecord(data.result) ? data.result : {};
  const isHere = data.step === item.step && typeof result.note === 'string';
  return isHere ? String(result.note) : undefined;
}

function tierOf(item: ItemState): string {
  const spec = item.artifacts.spec;
  const tier =
    typeof spec === 'object' && spec !== null && 'tier' in spec
      ? spec.tier
      : undefined;
  return typeof tier === 'string' ? tier : '?';
}

export function cardOf(s: Store, w: Workflow, id: number, now: Date): Card {
  const item = itemState(s, w, id);
  const project = s.projects().find((p) => p.id === item.projectId);
  const status = statusOf(item);
  return {
    status,
    added: 0,
    detail: details(item),
    id: item.id,
    note:
      (item.abandoned === null ? undefined : `abandoned: ${item.abandoned}`)
      ?? item.stuck
      ?? bouncedNote(item)
      ?? waitNote(s, item)
      ?? notes[item.step]
      ?? holder(item.with, item.step),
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

export type SourceOptions = {
  abandon?: (itemId: number, reason: string, deleteBranch: boolean) => string;
  help?: () => string;
  now?: () => Date;
  open?: (itemId: number) => string;
  projectId?: number;
  selection?: {
    get: () => number | undefined;
    set: (itemId: number) => void;
  };
};

function focused(view: View, itemId: number | undefined): View {
  const at = listed(view).findIndex((c) => c.id === itemId);
  return at < 0
    ? view
    : {
        ...view,
        cursor: at,
      };
}

function onItem(
  fn: (itemId: number, text: string) => string,
): (a: Action) => string {
  return (a) =>
    attempt(() => fn('itemId' in a ? a.itemId : 0, 'text' in a ? a.text : ''));
}

function handlersFor(
  s: Store,
  w: Workflow,
  options: SourceOptions,
): Record<Action['kind'], (a: Action) => string> {
  const { open, projectId } = options;
  return {
    abandon: (a) =>
      options.abandon && a.kind === 'abandon'
        ? attempt(
            () => options.abandon?.(a.itemId, a.text, a.deleteBranch) ?? '',
          )
        : 'abandoning works only in the real command center',
    approve: onItem((id) => {
      return `#${id} approved; now at ${move(s, w, id, 'approve').step}`;
    }),
    help: () => (options.help ? options.help() : keyHelp.join(' · ')),
    idea: (a): string => {
      if (projectId === undefined) {
        return 'run igor init in a repo to add ideas there';
      }
      const id = createItem(s, projectId, 'text' in a ? a.text : '');
      return open ? open(id) : `#${id} added`;
    },
    open: (a) =>
      open && 'itemId' in a
        ? open(a.itemId)
        : 'sessions open only in the real command center',
    push: onItem((id, text) => {
      pushBack(s, w, id, text);
      return `#${id} pushed back to ${itemState(s, w, id).step}`;
    }),
    quit: () => '',
    retry: onItem((id, text) => {
      retry(s, w, id, text);
      return `#${id} retried`;
    }),
  };
}

export function storeSource(
  s: Store,
  w: Workflow,
  options: SourceOptions = {},
): Source {
  const now = options.now ?? ((): Date => new Date());
  function cards(): Card[] {
    return s.items().map((i) => cardOf(s, w, i.id, now()));
  }
  const handlers = handlersFor(s, w, options);
  return {
    act: (action): string => handlers[action.kind](action),
    reload: (view): View =>
      focused(
        {
          ...view,
          cards: cards(),
        },
        options.selection?.get(),
      ),
    select: options.selection?.set,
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
