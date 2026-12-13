import type { ItemState } from '../item/index.ts';
import { isHeld, itemState, partOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Card, Status } from './view.ts';

const notes: Record<string, string> = {
  approve: 'Spec ready to approve',
  brainstorm: '⏎ to brainstorm it',
  pr: 'Igor is opening the PR',
  ready: 'Approved · g to start',
  review: 'Ready for your review',
  ship: 'Igor is merging the PR',
};

function age(from: string | undefined, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(from ?? '')) / 60_000);
  if (!(minutes >= 1)) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

const runEvents = [
  'item.abandoned',
  'item.moved',
  'run.recorded',
  'run.started',
];

function isRunning(store: Store, item: ItemState): boolean {
  const last = store
    .events({
      itemId: item.id,
    })
    .findLast((e) => runEvents.includes(e.type));
  return last?.type === 'run.started';
}

function igorStatus(store: Store, item: ItemState, isUp: boolean): Status {
  if (isUp && isRunning(store, item)) {
    return 'working';
  }
  return waitNote(store, item) === undefined ? 'queued' : 'checking';
}

function statusOf(store: Store, item: ItemState, isUp: boolean): Status {
  if (item.abandoned !== null) {
    return 'abandoned';
  }
  if (item.shelved !== null) {
    return 'shelved';
  }
  if (item.stuck !== null) {
    return 'stuck';
  }
  if (item.step === 'done') {
    return 'done';
  }
  if (item.with?.type === 'ready') {
    return 'ready';
  }
  return item.with?.type === 'operator'
    ? 'waiting'
    : igorStatus(store, item, isUp);
}

const doing: Record<string, string> = {
  build: 'building',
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

function waitNote(store: Store, item: ItemState): string | undefined {
  const last = store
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

type Queue = {
  isHeldNow: boolean;
  isUp: boolean;
  project: string;
};

function queuedNote(item: ItemState, queue: Queue): string {
  if (queue.isHeldNow) {
    return `after #${item.after}`;
  }
  return queue.isUp ? 'waiting its turn' : `no worker for ${queue.project}`;
}

function noteOf(
  store: Store,
  item: ItemState,
  status: Status,
  queue: Queue,
): string {
  return (
    (item.abandoned === null ? undefined : `abandoned: ${item.abandoned}`)
    ?? (item.shelved === null ? undefined : `shelved: ${item.shelved}`)
    ?? item.stuck
    ?? bouncedNote(item)
    ?? waitNote(store, item)
    ?? (status === 'queued' ? queuedNote(item, queue) : undefined)
    ?? (item.proposed === undefined
      ? undefined
      : 'The build proposes a revised spec')
    ?? notes[item.step]
    ?? holder(item.with, item.step)
  );
}

function titleOf(item: ItemState): string {
  const family = item.family;
  if (!family) {
    return item.title;
  }
  return `#${family.parent} ${partOf(family)}: ${item.title}`;
}

export function cardOf(
  store: Store,
  workflow: Workflow,
  id: number,
  now: Date,
  isUp = true,
): Card {
  const item = itemState(store, workflow, id);
  const project = store.projects().find((p) => p.id === item.projectId);
  const status = statusOf(store, item, isUp);
  const at =
    store
      .events({
        itemId: id,
      })
      .at(-1)?.createdAt ?? '';
  return {
    at,
    status,
    id: item.id,
    note: noteOf(store, item, status, {
      isUp,
      isHeldNow: isHeld(store, workflow, item),
      project: project?.name ?? '?',
    }),
    project: project?.name ?? '?',
    ...(item.restoresAt === null
      ? {}
      : {
          restoresAt: item.restoresAt,
        }),
    since: age(at, now),
    step: item.step,
    steps: workflow.steps.map((x) => x.name),
    tier: tierOf(item),
    title: titleOf(item),
  };
}
