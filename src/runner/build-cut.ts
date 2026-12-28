import type { RunRequest, RunResult } from '../engine/index.ts';
import { childrenOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { cutSlice } from './cut.ts';
import { hookFailed } from './retry-notes.ts';
import type { Ctx, Worked } from './types.ts';

const buildTimeoutMs = 2 * 60 * 60 * 1_000;

const buildMaxTurns = 200;

export function cutRequest(ctx: Ctx, isGroup: boolean): Partial<RunRequest> {
  const igor = ctx.deps.self ?? 'igor';
  const hook = `${igor} hook --item ${ctx.item.id} --base ${ctx.base}`;
  return {
    cut: {
      command: isGroup ? `${hook} --group` : hook,
    },
    maxTurns: buildMaxTurns,
    timeoutMs: buildTimeoutMs,
  };
}

function slicesOf(ctx: Ctx): string[] {
  return childrenOf(ctx.deps.store, ctx.workflow, ctx.item.id)
    .filter((c) => typeof c.family?.slice === 'number')
    .map((c) => `- slice ${c.family?.slice}: ${c.title}`);
}

export function isSliced(ctx: Ctx): boolean {
  return slicesOf(ctx).length > 0;
}

export function cutNotes(ctx: Ctx): string[] {
  const cut = slicesOf(ctx);
  return cut.length === 0
    ? []
    : [
        '',
        'Slices cut so far:',
        ...cut,
      ];
}

export function cutRest(
  ctx: Ctx,
  ran: RunResult,
  cwd: string,
): Worked | undefined {
  const artifact = isRecord(ran.artifact) ? ran.artifact : {};
  const done = cutSlice(
    {
      cwd,
      base: ctx.base,
      parent: ctx.item.id,
      store: ctx.deps.store,
      workflow: ctx.workflow,
    },
    String(artifact.commit ?? ''),
    String(artifact.summary ?? ''),
  );
  return done.ok || done.message.startsWith('Nothing')
    ? undefined
    : hookFailed(ctx, ran, done.message);
}
