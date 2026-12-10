import { itemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event, Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

const weekMs = 7 * 24 * 3_600 * 1_000;

function isShipped(event: Event): boolean {
  return (
    event.type === 'item.moved'
    && isRecord(event.data)
    && event.data.to === 'done'
  );
}

export function weekLine(store: Store, workflow: Workflow, now: Date): string {
  const since = now.getTime() - weekMs;
  const recent = store.events().filter((e) => Date.parse(e.createdAt) >= since);
  function count(type: string): number {
    return recent.filter((e) => e.type === type).length;
  }
  const stuck = store
    .items()
    .filter((i) => itemState(store, workflow, i.id).stuck !== null).length;
  return [
    `this week: shipped ${recent.filter(isShipped).length}`,
    `pushbacks ${count('pushback.opened')}`,
    `retried ${count('item.retried')}`,
    `stuck ${stuck}`,
  ].join(' · ');
}
