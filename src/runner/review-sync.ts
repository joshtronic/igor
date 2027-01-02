import { reviewSnapshot } from '../forge/index.ts';
import type { ItemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { RunnerDeps } from './types.ts';

const polls = new WeakMap<Store, Map<number, number>>();

function isDue(store: Store, id: number, now: Date): boolean {
  const times = polls.get(store) ?? new Map<number, number>();
  polls.set(store, times);
  if ((times.get(id) ?? 0) > now.getTime()) {
    return false;
  }
  times.set(id, now.getTime() + 60_000);
  return true;
}

function record(store: Store, itemId: number, data: object): void {
  const last = store
    .events({
      itemId,
    })
    .findLast((entry) =>
      [
        'item.moved',
        'review.decision',
      ].includes(entry.type),
    );
  if (JSON.stringify(last?.data) !== JSON.stringify(data)) {
    store.append({
      data,
      itemId,
      type: 'review.decision',
    });
  }
}

export function syncReview(deps: RunnerDeps, item: ItemState, now: Date): void {
  const { store } = deps;
  const pr = item.artifacts.pr;
  if (
    item.step !== 'review'
    || item.stuck
    || item.shelved
    || item.abandoned
    || !isRecord(pr)
    || typeof pr.number !== 'number'
    || !isDue(store, item.id, now)
  ) {
    return;
  }
  const project = store.projects().find((p) => p.id === item.projectId);
  if (!project) {
    return;
  }
  let snapshot: ReturnType<typeof reviewSnapshot>;
  try {
    snapshot = reviewSnapshot(deps.ghBin ?? 'gh', project.path, pr.number);
  } catch (error) {
    console.error('GitHub review lookup failed', String(error));
    return;
  }
  if (!snapshot.ok) {
    return;
  }
  const { decision } = snapshot;
  record(store, item.id, {
    decision,
    comments: decision === 'CHANGES_REQUESTED' ? snapshot.changes : [],
    number: pr.number,
  });
}
