import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Outcome } from '../workflow/index.ts';

const senders: Record<string, string> = {
  approve: 'operator',
  gates: 'gate',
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
