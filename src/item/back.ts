import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Outcome, Workflow } from '../workflow/index.ts';

const senders: Record<string, string> = {
  approve: 'operator',
  gates: 'gate',
  grade: 'reviewer',
  pr: 'ci',
  review: 'operator',
  ship: 'ci',
};

export function backOf(
  store: Store,
  itemId: number,
  from: string,
  why: string,
): Record<string, unknown> {
  const earlier = store
    .events({
      itemId,
    })
    .filter((e) => e.type === 'item.moved' && isRecord(e.data) && e.data.back);
  return {
    why,
    by: senders[from] ?? from,
    round: earlier.length + 1,
  };
}

const backs: Outcome[] = [
  'fail',
  'pushback',
];

export function isBack(outcome: Outcome): boolean {
  return backs.includes(outcome);
}

export function waitedOf(
  store: Store,
  workflow: Workflow,
  itemId: number,
  from: string,
): {
  waited?: number;
} {
  const step = workflow.steps.find((s) => s.name === from);
  if (step?.actor.type !== 'operator') {
    return {};
  }
  const entered = store
    .events({
      itemId,
    })
    .findLast(
      (e) =>
        e.type === 'item.created'
        || (e.type === 'item.moved' && isRecord(e.data) && e.data.to === from),
    );
  const since = Date.parse(entered?.createdAt ?? '');
  return {
    waited: Math.round((Date.now() - since) / 1_000),
  };
}
