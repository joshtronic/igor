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

function ids(s: Store, type: string, itemId?: number): number[] {
  return s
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
  s: Store,
  w: Workflow,
  itemId: number,
  note: string,
): number {
  return s.transaction(() => {
    const { step, with: actor } = itemState(s, w, itemId);
    if (actor?.type !== 'operator') {
      fail(`item #${itemId} at ${step} is not waiting on you`);
    }
    if (note.trim() === '') {
      fail('a pushback needs a note');
    }
    const pushbackId = Math.max(0, ...ids(s, 'pushback.opened')) + 1;
    s.append({
      itemId,
      data: {
        note,
        pushbackId,
        step,
      },
      type: 'pushback.opened',
    });
    move(s, w, itemId, 'pushback');
    return pushbackId;
  });
}

export function resolveFromBuild(
  s: Store,
  itemId: number,
  build: BuildPushbacks,
): void {
  s.transaction(() => {
    const closed = new Set(ids(s, 'pushback.resolved', itemId));
    const open = new Set(
      ids(s, 'pushback.opened', itemId).filter((id) => !closed.has(id)),
    );
    for (const p of build.pushbacks.filter((x) => open.has(x.id))) {
      s.append({
        itemId,
        data: {
          pushbackId: p.id,
          resolution: {
            kind: p.resolution,
            name: p.name,
            reason: p.reason,
          },
        },
        type: 'pushback.resolved',
      });
    }
  });
}
