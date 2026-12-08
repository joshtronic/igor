import type { ItemState } from '../item/index.ts';
import { isHeld, itemState, slicesOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Card, Status } from './view.ts';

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

const runEvents = [
  'item.abandoned',
  'item.moved',
  'run.recorded',
  'run.started',
];

function isRunning(s: Store, item: ItemState): boolean {
  const last = s
    .events({
      itemId: item.id,
    })
    .findLast((e) => runEvents.includes(e.type));
  return last?.type === 'run.started';
}

function igorStatus(s: Store, item: ItemState, isUp: boolean): Status {
  if (isUp && isRunning(s, item)) {
    return 'working';
  }
  return waitNote(s, item) === undefined ? 'queued' : 'checking';
}

function statusOf(s: Store, item: ItemState, isUp: boolean): Status {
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
  return item.with?.type === 'operator' ? 'waiting' : igorStatus(s, item, isUp);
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

type Queue = {
  isHeldNow: boolean;
  isUp: boolean;
  project: string;
};

function queuedNote(item: ItemState, q: Queue): string {
  if (q.isHeldNow) {
    return `after #${item.after}`;
  }
  return q.isUp ? 'waiting its turn' : `no worker for ${q.project}`;
}

function splitNote(item: ItemState): string | undefined {
  const n = slicesOf(item.artifacts.spec).length;
  return n === 0 ? undefined : `Split into ${n} slices`;
}

function noteOf(s: Store, item: ItemState, status: Status, q: Queue): string {
  return (
    (item.abandoned === null ? undefined : `abandoned: ${item.abandoned}`)
    ?? (item.shelved === null ? undefined : `shelved: ${item.shelved}`)
    ?? item.stuck
    ?? bouncedNote(item)
    ?? waitNote(s, item)
    ?? (status === 'queued' ? queuedNote(item, q) : undefined)
    ?? splitNote(item)
    ?? (item.proposed === undefined
      ? undefined
      : 'The build proposes a revised spec')
    ?? notes[item.step]
    ?? holder(item.with, item.step)
  );
}

export function cardOf(
  s: Store,
  w: Workflow,
  id: number,
  now: Date,
  isUp = true,
): Card {
  const item = itemState(s, w, id);
  const project = s.projects().find((p) => p.id === item.projectId);
  const status = statusOf(s, item, isUp);
  const at =
    s
      .events({
        itemId: id,
      })
      .at(-1)?.createdAt ?? '';
  return {
    at,
    status,
    id: item.id,
    note: noteOf(s, item, status, {
      isUp,
      isHeldNow: isHeld(s, w, item),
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
    steps: w.steps.map((x) => x.name),
    tier: tierOf(item),
    title: item.title,
  };
}
