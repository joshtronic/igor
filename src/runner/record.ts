import type { RunResult } from '../engine/index.ts';
import type { ItemState } from '../item/index.ts';
import { belowOf, itemState, move } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Outcome } from '../workflow/index.ts';
import type { Ctx, Worked } from './types.ts';

export type Conflicts = {
  base: string;
  files: string[];
};

export type RunNote = {
  ok: boolean;
  outcome: string;
  conflicts?: Conflicts;
  files?: string[];
  log?: string;
  note?: string;
  reason?: string;
  waitUntil?: string;
};

const outageWaits = [
  1,
  5,
  15,
];

const minute = 60 * 1_000;

export function record(ctx: Ctx, note: RunNote): void {
  ctx.deps.store.append({
    data: {
      result: note,
      step: ctx.item.step,
      ...(ctx.made
        ? {
            made: ctx.made,
          }
        : {}),
      ...(ctx.spent
        ? {
            spent: ctx.spent,
          }
        : {}),
    },
    itemId: ctx.item.id,
    type: 'run.recorded',
  });
}

export function runsOf(
  store: Store,
  itemId: number,
  step: string,
): Record<string, unknown>[] {
  return store
    .events({
      itemId,
    })
    .filter((e) => e.type === 'run.recorded')
    .map((e) => (isRecord(e.data) ? e.data : {}))
    .filter((d) => d.step === step)
    .map((d) => (isRecord(d.result) ? d.result : {}));
}

export function runsAt(
  store: Store,
  item: ItemState,
): Record<string, unknown>[] {
  return runsOf(store, item.id, item.step);
}

export function runCount(store: Store, itemId: number): number {
  return store
    .events({
      itemId,
    })
    .filter((e) => e.type === 'run.recorded').length;
}

export function isWaiting(store: Store, item: ItemState, now: Date): boolean {
  const until = runsAt(store, item).at(-1)?.waitUntil;
  return typeof until === 'string' && Date.parse(until) > now.getTime();
}

function outagesInRow(store: Store, item: ItemState): number {
  const runs = runsAt(store, item);
  const last = runs.findLastIndex((r) => r.outcome !== 'api_unavailable');
  return runs.length - last - 1;
}

export function moved(ctx: Ctx, outcome: Outcome, reason?: string): Worked {
  move(ctx.deps.store, ctx.workflow, ctx.item.id, outcome, reason);
  return {
    outcome,
    itemId: ctx.item.id,
    step: ctx.item.step,
    ...(reason === undefined
      ? {}
      : {
          reason,
        }),
  };
}

const sliceWaitMs = 60 * 1_000;

export function waitOnBelow(
  ctx: Ctx,
  isReady: (below: ItemState) => boolean,
  what: string,
): Worked | undefined {
  const below = belowOf(ctx.deps.store, ctx.workflow, ctx.item);
  if (!below || isReady(below)) {
    return undefined;
  }
  const reason = `waiting on slice ${below.family?.slice}${what}`;
  return recorded(ctx, {
    reason,
    note: reason,
    ok: false,
    outcome: 'slice_below',
    waitUntil: new Date(ctx.now.getTime() + sliceWaitMs).toISOString(),
  });
}

function isCutting(ctx: Ctx, parentId: number): boolean {
  const parent = itemState(ctx.deps.store, ctx.workflow, parentId);
  const step = ctx.workflow.steps.find((s) => s.name === parent.step);
  return parent.step !== 'done' && step?.actor.type !== 'feature';
}

export function waitOnCutting(ctx: Ctx): Worked | undefined {
  const family = ctx.item.family;
  if (typeof family?.slice !== 'number' || !isCutting(ctx, family.parent)) {
    return undefined;
  }
  const reason = 'waiting on the build to finish cutting';
  return recorded(ctx, {
    reason,
    note: reason,
    ok: false,
    outcome: 'cutting',
    waitUntil: new Date(ctx.now.getTime() + sliceWaitMs).toISOString(),
  });
}

export function recorded(ctx: Ctx, note: RunNote): Worked {
  record(ctx, note);
  return {
    itemId: ctx.item.id,
    outcome: 'recorded',
    step: ctx.item.step,
  };
}

function waitFor(ctx: Ctx, ran: RunResult): number | undefined {
  if (ran.result === 'usage_limit') {
    const at = ran.retryAt ? Date.parse(ran.retryAt) : Number.NaN;
    const now = ctx.now.getTime();
    return at > now ? at : now + 15 * minute;
  }
  const waits = outageWaits[outagesInRow(ctx.deps.store, ctx.item)];
  return ran.result === 'api_unavailable' && waits !== undefined
    ? ctx.now.getTime() + waits * minute
    : undefined;
}

export function failed(ctx: Ctx, ran: RunResult): Worked {
  const until = waitFor(ctx, ran);
  const reason = `${ran.result}: ${ran.reason ?? 'no reason given'}`;
  return recorded(ctx, {
    reason,
    log: ran.log,
    ok: false,
    outcome: ran.result,
    ...(until === undefined
      ? {}
      : {
          waitUntil: new Date(until).toISOString(),
        }),
  });
}
