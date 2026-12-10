import type { ItemState } from '../item/index.ts';
import { itemState } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type InboxFilter = {
  projects?: string[];
};

function isForOperator(item: ItemState): boolean {
  const isAsking = item.with?.type === 'operator' || item.stuck !== null;
  return isAsking && item.shelved === null;
}

export function operatorInbox(
  store: Store,
  workflow: Workflow,
  filter: InboxFilter = {},
): ItemState[] {
  const names = new Map(
    store.projects().map((p) => [
      p.id,
      p.name,
    ]),
  );
  const wanted = filter.projects;
  const items = store
    .items()
    .filter((i) => !wanted || wanted.includes(names.get(i.projectId) ?? ''))
    .map((i) => itemState(store, workflow, i.id))
    .filter(isForOperator);
  return [
    ...items.filter((i) => i.stuck !== null),
    ...items.filter((i) => i.stuck === null),
  ];
}

export function waitingLine(
  store: Store,
  workflow: Workflow,
  projectId?: number,
): string {
  const mine = operatorInbox(store, workflow).filter(
    (i) => projectId === undefined || i.projectId === projectId,
  );
  const items = mine.map((i) =>
    i.stuck === null ? `#${i.id} at ${i.step}` : `#${i.id} stuck at ${i.step}`,
  );
  return items.length > 0
    ? `waiting on you: ${items.join(', ')}`
    : 'nothing to do';
}
