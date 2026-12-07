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
  s: Store,
  w: Workflow,
  itemId: number,
  reason: string,
): ItemState {
  const state = itemState(s, w, itemId);
  refuseIf(closed(state));
  needReason(reason, 'abandoning');
  return state;
}

export type Abandoned = {
  deleteBranch: boolean;
  isOnOrigin: boolean;
  reason: string;
};

export function abandon(s: Store, itemId: number, how: Abandoned): void {
  s.append({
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

export function resume(s: Store, w: Workflow, itemId: number): ItemState {
  return s.transaction(() => {
    if (itemState(s, w, itemId).shelved === null) {
      fail(`item #${itemId} is not shelved`);
    }
    s.append({
      itemId,
      data: {},
      type: 'item.resumed',
    });
    return itemState(s, w, itemId);
  });
}

export function checkRestore(s: Store, w: Workflow, itemId: number): ItemState {
  const state = itemState(s, w, itemId);
  if (state.abandoned === null) {
    fail(`item #${itemId} is not abandoned`);
  }
  return state;
}

export function restore(
  s: Store,
  w: Workflow,
  itemId: number,
  step: string,
): ItemState {
  return s.transaction(() => {
    checkRestore(s, w, itemId);
    s.append({
      itemId,
      data: {
        step,
      },
      type: 'item.restored',
    });
    return itemState(s, w, itemId);
  });
}
