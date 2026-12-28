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

export function createChild(
  store: Store,
  workflow: Workflow,
  child: Child,
): number {
  return store.transaction(() => {
    const { projectId } = itemState(store, workflow, child.parent);
    const itemId = store.addItem(projectId);
    store.append({
      itemId,
      data: {
        family: {
          base: child.base,
          branch: child.branch,
          merges: child.merges,
          parent: child.parent,
          slice: child.slice,
          ...(child.trim
            ? {
                trim: true,
              }
            : {}),
        },
        idea: child.summary,
        step: child.step,
        title: child.title,
      },
      type: 'item.created',
    });
    itemState(store, workflow, itemId);
    return itemId;
  });
}

export function childrenOf(
  store: Store,
  workflow: Workflow,
  parent: number,
): ItemState[] {
  return store
    .items()
    .map((i) => itemState(store, workflow, i.id))
    .filter((i) => i.family?.parent === parent);
}

export function belowOf(
  store: Store,
  workflow: Workflow,
  item: ItemState,
): ItemState | undefined {
  const slice = item.family?.slice;
  return typeof slice === 'number' && item.family
    ? childrenOf(store, workflow, item.family.parent).find(
        (c) => c.family?.slice === slice - 1,
      )
    : undefined;
}

export function partOf(family: Family): string {
  if (family.trim) {
    return 'trim';
  }
  return family.slice === null ? 'sync' : `slice ${family.slice}`;
}

export function featureBranchOf(item: ItemState): string {
  return `${branchOf(item)}-feature`;
}

export function baseOf(
  store: Store,
  workflow: Workflow,
  item: ItemState,
  defaultBranch: string,
): string {
  const family = item.family;
  if (!family) {
    return defaultBranch;
  }
  const below = childrenOf(store, workflow, family.parent).find(
    (c) => c.family?.branch === family.base,
  );
  return below?.step === 'done'
    ? featureBranchOf(itemState(store, workflow, family.parent))
    : family.base;
}
