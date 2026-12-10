import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { fail } from './history.ts';
import type { ItemState } from './state.ts';
import {
  closed,
  itemState,
  needReason,
  reasoned,
  refuseIf,
  shelvedNote,
} from './state.ts';

export function checkAbandon(
  store: Store,
  workflow: Workflow,
  itemId: number,
  reason: string,
): ItemState {
  const state = itemState(store, workflow, itemId);
  refuseIf(closed(state));
  needReason(reason, 'abandoning');
  return state;
}

export type Abandoned = {
  deleteBranch: boolean;
  isOnOrigin: boolean;
  reason: string;
};

export function abandon(store: Store, itemId: number, how: Abandoned): void {
  store.append({
    itemId,
    data: {
      deleteBranch: how.deleteBranch,
      onOrigin: how.isOnOrigin,
      reason: how.reason.trim(),
    },
    type: 'item.abandoned',
  });
}

export const shelve = reasoned({
  check: (state) => closed(state) ?? shelvedNote(state),
  type: 'item.shelved',
  what: 'shelving',
});

export function resume(
  store: Store,
  workflow: Workflow,
  itemId: number,
): ItemState {
  return store.transaction(() => {
    if (itemState(store, workflow, itemId).shelved === null) {
      fail(`item #${itemId} is not shelved`);
    }
    store.append({
      itemId,
      data: {},
      type: 'item.resumed',
    });
    return itemState(store, workflow, itemId);
  });
}

export function checkRestore(
  store: Store,
  workflow: Workflow,
  itemId: number,
): ItemState {
  const state = itemState(store, workflow, itemId);
  if (state.abandoned === null) {
    fail(`item #${itemId} is not abandoned`);
  }
  return state;
}

export function restore(
  store: Store,
  workflow: Workflow,
  itemId: number,
  step: string,
): ItemState {
  return store.transaction(() => {
    checkRestore(store, workflow, itemId);
    store.append({
      itemId,
      data: {
        step,
      },
      type: 'item.restored',
    });
    return itemState(store, workflow, itemId);
  });
}
