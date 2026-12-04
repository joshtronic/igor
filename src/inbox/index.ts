import type { ItemState } from '../item/index.ts';
import { itemState } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type InboxFilter = {
  projects?: string[];
};

function isForOperator(item: ItemState): boolean {
  return item.with?.type === 'operator' || item.stuck !== null;
}

export function operatorInbox(
  s: Store,
  w: Workflow,
  filter: InboxFilter = {},
): ItemState[] {
  const names = new Map(
    s.projects().map((p) => [
      p.id,
      p.name,
    ]),
  );
  const wanted = filter.projects;
  const items = s
    .items()
    .filter((i) => !wanted || wanted.includes(names.get(i.projectId) ?? ''))
    .map((i) => itemState(s, w, i.id))
    .filter(isForOperator);
  return [
    ...items.filter((i) => i.stuck !== null),
    ...items.filter((i) => i.stuck === null),
  ];
}
