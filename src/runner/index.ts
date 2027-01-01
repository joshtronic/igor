import type { ItemState } from '../item/index.ts';
import { baseOf, isHeld, itemState, noteInterrupted } from '../item/index.ts';
import { readConfig } from '../project/index.ts';
import { changeWorkflow, isForWorker } from '../workflow/index.ts';
import { featureStep } from './feature-step.ts';
import { gradeStep } from './grade.ts';
import { withLock } from './lock.ts';
import { gatesStep, proofStep } from './machine.ts';
import { prStep } from './pr-step.ts';
import { isWaiting, runsOf } from './record.ts';
import { syncReview } from './review-sync.ts';
import { runStep } from './run-step.ts';
import { formatProblem, schemaFor } from './schemas.ts';
import { shipStep } from './ship-step.ts';
import type { Ctx, RunnerDeps, Worked } from './types.ts';
import { warnProject } from './warned.ts';

export type { AbandonDeps } from './abandon.ts';
export { abandonItem } from './abandon.ts';
export type { Cut, CutDeps } from './cut.ts';
export { cutSlice } from './cut.ts';
export type { Spot } from './group.ts';
export { spotsOf } from './group.ts';
export type { Locked } from './lock.ts';
export { holderOf, isWorkerUp, take } from './lock.ts';
export { runCount } from './record.ts';
export { restoreItem } from './restore.ts';
export type { RunnerDeps, Worked };
export { formatProblem, schemaFor, withLock };

function stepFor(ctx: Ctx): Promise<Worked> | Worked {
  const actor = ctx.item.with;
  const artifact =
    ctx.workflow.steps.find((s) => s.name === ctx.item.step)?.artifact ?? '';
  if (actor?.type === 'igor') {
    return runStep(ctx, ctx.item.step, artifact);
  }
  if (actor?.type === 'gates') {
    return gatesStep(ctx);
  }
  if (actor?.type === 'pr') {
    return prStep(ctx);
  }
  if (actor?.type === 'feature') {
    return featureStep(ctx);
  }
  if (actor?.type === 'grade') {
    return gradeStep(ctx);
  }
  return actor?.type === 'proof' ? proofStep(ctx) : shipStep(ctx);
}

function isCapped(deps: RunnerDeps, item: ItemState, cap: number): boolean {
  if (item.step !== 'build' || runsOf(deps.store, item.id, 'build').length) {
    return false;
  }
  const waiting = deps.store
    .items()
    .filter((i) => i.projectId === item.projectId)
    .filter(
      (i) => itemState(deps.store, changeWorkflow, i.id).step === 'review',
    );
  return waiting.length >= cap;
}

function ctxFor(deps: RunnerDeps, itemId: number, now: Date): Ctx | undefined {
  const workflow = changeWorkflow;
  const item = itemState(deps.store, workflow, itemId);
  const isMine = isForWorker(item.with);
  const isPaused =
    item.stuck !== null
    || item.shelved !== null
    || isHeld(deps.store, workflow, item);
  if (!isMine || isPaused || isWaiting(deps.store, item, now)) {
    return undefined;
  }
  const project = deps.store.projects().find((p) => p.id === item.projectId);
  if (!project) {
    return undefined;
  }
  const cfg = readConfig(project.path, deps.configDir);
  if (isCapped(deps, item, cfg.waitingCap)) {
    return undefined;
  }
  return {
    cfg,
    deps,
    item,
    now,
    project,
    workflow,
    base: baseOf(deps.store, workflow, item, cfg.defaultBranch),
  };
}

export async function workOnce(deps: RunnerDeps): Promise<Worked | null> {
  const now = deps.now?.() ?? new Date();
  const items = deps.store
    .items()
    .filter(
      (i) => deps.projectId === undefined || i.projectId === deps.projectId,
    );
  for (const { id } of items) {
    noteInterrupted(deps.store, changeWorkflow, id);
    syncReview(deps, itemState(deps.store, changeWorkflow, id), now);
    const ctx = ctxFor(deps, id, now);
    if (ctx) {
      deps.store.append({
        data: {
          step: ctx.item.step,
        },
        itemId: id,
        type: 'run.started',
      });
      warnProject(deps.store, id, ctx.project.path, deps.configDir);
      return await stepFor(ctx);
    }
  }
  return null;
}
