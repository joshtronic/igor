import { itemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event, Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

const weekMs = 7 * 24 * 3_600 * 1_000;

function isShipped(e: Event): boolean {
  return e.type === 'item.moved' && isRecord(e.data) && e.data.to === 'done';
}

export function weekLine(s: Store, w: Workflow, now: Date): string {
  const since = now.getTime() - weekMs;
  const recent = s.events().filter((e) => Date.parse(e.createdAt) >= since);
  function count(type: string): number {
    return recent.filter((e) => e.type === type).length;
  }
  const stuck = s
    .items()
    .filter((i) => itemState(s, w, i.id).stuck !== null).length;
  return [
    `this week: shipped ${recent.filter(isShipped).length}`,
    `pushbacks ${count('pushback.opened')}`,
    `retried ${count('item.retried')}`,
    `stuck ${stuck}`,
  ].join(' · ');
}
