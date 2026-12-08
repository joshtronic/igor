import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { fail } from './history.ts';
import type { ItemState } from './state.ts';
import { closed, itemState, refuseIf } from './state.ts';

function isLoop(s: Store, w: Workflow, itemId: number, other: number): boolean {
  const seen = new Set<number>();
  let at: number | null = other;
  while (at !== null && !seen.has(at)) {
    if (at === itemId) {
      return true;
    }
    seen.add(at);
    at = itemState(s, w, at).after;
  }
  return false;
}

export function setAfter(
  s: Store,
  w: Workflow,
  itemId: number,
  other: number,
): void {
  s.transaction(() => {
    const item = itemState(s, w, itemId);
    refuseIf(closed(item));
    if (other === itemId) {
      fail(`item #${itemId} can't come after itself`);
    }
    if (itemState(s, w, other).projectId !== item.projectId) {
      fail(`item #${other} is in another project`);
    }
    if (isLoop(s, w, itemId, other)) {
      fail(`#${itemId} after #${other} would make a loop`);
    }
    s.append({
      itemId,
      data: {
        after: other,
      },
      type: 'item.after',
    });
  });
}

export function isHeld(s: Store, w: Workflow, item: ItemState): boolean {
  return item.after !== null && itemState(s, w, item.after).step !== 'done';
}
