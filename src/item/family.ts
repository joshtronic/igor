import { branchOf } from '../git/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import type { Family } from './history.ts';
import type { ItemState } from './state.ts';
import { itemState } from './state.ts';

export type Child = Family & {
  step: string;
  summary: string;
  title: string;
};

export function createChild(s: Store, w: Workflow, c: Child): number {
  return s.transaction(() => {
    const { projectId } = itemState(s, w, c.parent);
    const itemId = s.addItem(projectId);
    s.append({
      itemId,
      data: {
        family: {
          base: c.base,
          branch: c.branch,
          merges: c.merges,
          parent: c.parent,
          slice: c.slice,
        },
        idea: c.summary,
        step: c.step,
        title: c.title,
      },
      type: 'item.created',
    });
    itemState(s, w, itemId);
    return itemId;
  });
}

export function childrenOf(s: Store, w: Workflow, parent: number): ItemState[] {
  return s
    .items()
    .map((i) => itemState(s, w, i.id))
    .filter((i) => i.family?.parent === parent);
}

export function belowOf(
  s: Store,
  w: Workflow,
  item: ItemState,
): ItemState | undefined {
  const slice = item.family?.slice;
  return typeof slice === 'number' && item.family
    ? childrenOf(s, w, item.family.parent).find(
        (c) => c.family?.slice === slice - 1,
      )
    : undefined;
}

export function partOf(family: Family): string {
  return family.slice === null ? 'sync' : `slice ${family.slice}`;
}

export function featureBranchOf(item: ItemState): string {
  return `${branchOf(item)}-feature`;
}

export function baseOf(
  s: Store,
  w: Workflow,
  item: ItemState,
  defaultBranch: string,
): string {
  const family = item.family;
  if (!family) {
    return defaultBranch;
  }
  const below = childrenOf(s, w, family.parent).find(
    (c) => c.family?.branch === family.base,
  );
  return below?.step === 'done'
    ? featureBranchOf(itemState(s, w, family.parent))
    : family.base;
}
