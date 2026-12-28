import { IgorError } from '../errors/index.ts';
import { itemState, move } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type Pushback = {
  id: number;
  note: string;
  step: string;
  resolution?: {
    kind: string;
    name: string;
    reason: string;
  };
};

export type BuildPushbacks = {
  pushbacks: {
    id: number;
    name: string;
    reason: string;
    resolution: string;
  }[];
};

function fail(message: string): never {
  throw new IgorError('pushback', message);
}

function ids(store: Store, type: string, itemId?: number): number[] {
  return store
    .events(
      itemId === undefined
        ? {}
        : {
            itemId,
          },
    )
    .filter((e) => e.type === type)
    .map((e) => (isRecord(e.data) ? Number(e.data.pushbackId) : Number.NaN))
    .filter((id) => !Number.isNaN(id));
}

export function pushBack(
  store: Store,
  workflow: Workflow,
  itemId: number,
  note: string,
): number {
  return store.transaction(() => {
    const { step, with: actor } = itemState(store, workflow, itemId);
    if (actor?.type !== 'operator') {
      fail(`item #${itemId} at ${step} is not waiting on you`);
    }
    if (note.trim() === '') {
      fail('a pushback needs a note');
    }
    const pushbackId = Math.max(0, ...ids(store, 'pushback.opened')) + 1;
    store.append({
      itemId,
      data: {
        note,
        pushbackId,
        step,
      },
      type: 'pushback.opened',
    });
    move(store, workflow, itemId, 'pushback', note);
    return pushbackId;
  });
}

export function resolveFromBuild(
  store: Store,
  itemId: number,
  build: BuildPushbacks,
): void {
  store.transaction(() => {
    const closed = new Set(ids(store, 'pushback.resolved', itemId));
    const open = new Set(
      ids(store, 'pushback.opened', itemId).filter((id) => !closed.has(id)),
    );
    for (const pushback of build.pushbacks.filter((x) => open.has(x.id))) {
      store.append({
        itemId,
        data: {
          pushbackId: pushback.id,
          resolution: {
            kind: pushback.resolution,
            name: pushback.name,
            reason: pushback.reason,
          },
        },
        type: 'pushback.resolved',
      });
    }
  });
}
