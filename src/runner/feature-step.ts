import { childrenOf } from '../item/index.ts';
import { recorded } from './record.ts';
import type { Ctx, Worked } from './types.ts';

const featureWaitMs = 60 * 1000;

export function featureStep(ctx: Ctx): Worked {
  const open = childrenOf(ctx.deps.store, ctx.w, ctx.item.id).filter(
    (c) => c.step !== 'done' && c.abandoned === null,
  );
  const reason = `waiting on ${open.length} open slices`;
  return recorded(ctx, {
    reason,
    note: reason,
    ok: false,
    outcome: 'slices_open',
    waitUntil: new Date(ctx.now.getTime() + featureWaitMs).toISOString(),
  });
}
