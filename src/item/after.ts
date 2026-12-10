import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { fail } from './history.ts';
import type { ItemState } from './state.ts';
import { closed, itemState, refuseIf } from './state.ts';

function isLoop(
  store: Store,
  workflow: Workflow,
  itemId: number,
  other: number,
): boolean {
  const seen = new Set<number>();
  let at: number | null = other;
  while (at !== null && !seen.has(at)) {
    if (at === itemId) {
      return true;
    }
    seen.add(at);
    at = itemState(store, workflow, at).after;
  }
  return false;
}

export function setAfter(
  store: Store,
  workflow: Workflow,
  itemId: number,
  other: number,
): void {
  store.transaction(() => {
    const item = itemState(store, workflow, itemId);
    refuseIf(closed(item));
    if (other === itemId) {
      fail(`item #${itemId} can't come after itself`);
    }
    if (itemState(store, workflow, other).projectId !== item.projectId) {
      fail(`item #${other} is in another project`);
    }
    if (isLoop(store, workflow, itemId, other)) {
      fail(`#${itemId} after #${other} would make a loop`);
    }
    store.append({
      itemId,
      data: {
        after: other,
      },
      type: 'item.after',
    });
  });
}

export function isHeld(
  store: Store,
  workflow: Workflow,
  item: ItemState,
): boolean {
  return (
    item.after !== null
    && itemState(store, workflow, item.after).step !== 'done'
  );
}
