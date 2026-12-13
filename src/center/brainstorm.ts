import type { Result } from './keys.ts';
import type { Choice, View } from './view.ts';
import { selected } from './view.ts';

export function choices(view: View): Choice[] {
  return (view.projects ?? []).toSorted((a, b) => a.name.localeCompare(b.name));
}

function startAt(view: View, list: Choice[]): number {
  const name = selected(view)?.project;
  const byCard = list.findIndex((c) => c.name === name);
  return Math.max(
    0,
    byCard >= 0 ? byCard : list.findIndex((c) => c.id === view.home),
  );
}

export function startBrainstorm(view: View): Result {
  const list = choices(view);
  const chosen = list[startAt(view, list)];
  if (!chosen) {
    return {
      view: {
        ...view,
        message: 'run igor init in a repo to brainstorm there',
      },
    };
  }
  return {
    view,
    action: {
      kind: 'brainstorm',
      projectId: chosen.id,
    },
  };
}
