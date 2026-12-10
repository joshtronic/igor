import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RunResult } from '../engine/index.ts';
import {
  changedLines,
  commitWork,
  conflictsLeft,
  createWorktree,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { itemState, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { BuildPushbacks } from '../pushback/index.ts';
import { resolveFromBuild } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { failed, moved, record, recorded, runCount } from './record.ts';
import { failureNotes, hookFailed } from './retry-notes.ts';
import { formatProblem, schemaFor } from './schemas.ts';
import { scratchWorktree } from './scratch.ts';
import {
  cutLeftover,
  cutNotes,
  cutRequest,
  cutRest,
  isSliced,
  prepareSlicing,
  sliceNotes,
} from './slice-step.ts';
import type { Ctx, Worked } from './types.ts';

const summaryCap = 600;

const runTimeoutMs = 30 * 60 * 1_000;

const runMaxTurns = 60;

function ideaOf(store: Store, itemId: number): string {
  const created = store
    .events({
      itemId,
    })
    .find((e) => e.type === 'item.created');
  const idea = isRecord(created?.data) ? created.data.idea : undefined;
  return typeof idea === 'string' ? idea : '';
}

export function contextFor(store: Store, item: ItemState): string {
  const spec = item.artifacts.spec;
  const open = item.openPushbacks.map(
    (p) => `- #${p.id} at ${p.step}: ${p.note}`,
  );
  return [
    `Item #${item.id}: ${item.title}`,
    '',
    'The idea:',
    ideaOf(store, item.id),
    ...(spec === undefined
      ? []
      : [
          '',
          'The approved spec:',
          JSON.stringify(spec, null, 2),
        ]),
    ...(open.length === 0
      ? []
      : [
          '',
          'Open pushbacks:',
          ...open,
        ]),
    ...failureNotes(store, item),
  ].join('\n');
}

function trimmed(artifact: unknown): unknown {
  if (!isRecord(artifact) || typeof artifact.summary !== 'string') {
    return artifact;
  }
  const summary = artifact.summary;
  return summary.length > summaryCap
    ? {
        ...artifact,
        summary: `${summary.slice(0, summaryCap)}…`,
      }
    : artifact;
}

function pushbacksOf(artifact: unknown): BuildPushbacks {
  const listed = isRecord(artifact) ? artifact.pushbacks : undefined;
  return {
    pushbacks: (Array.isArray(listed) ? listed : [])
      .filter(isRecord)
      .map((p) => ({
        id: Number(p.id),
        name: String(p.name),
        reason: String(p.reason),
        resolution: String(p.resolution),
      })),
  };
}

function workdir(ctx: Ctx, artifact: string, seq: number): string {
  const { deps, item, project } = ctx;
  const base = `origin/${ctx.base}`;
  if (artifact === 'slices') {
    return prepareSlicing(ctx);
  }
  return artifact === 'spec'
    ? scratchWorktree(project.path, deps.stateDir, item.id, seq, base)
    : createWorktree(project.path, deps.stateDir, item, base).path;
}

function committed(
  ctx: Ctx,
  ran: RunResult,
  cwd: string,
  sliced: boolean,
): Worked | undefined {
  const left = conflictsLeft(cwd);
  if (left.length > 0) {
    return recorded(ctx, {
      log: ran.log,
      ok: false,
      outcome: 'conflicts_left',
      reason: `conflict markers left in ${left.join(', ')}`,
    });
  }
  if (sliced) {
    return undefined;
  }
  const message = isRecord(ran.artifact) ? String(ran.artifact.commit) : '';
  const commit = commitWork(cwd, message);
  return commit.ok ? undefined : hookFailed(ctx, ran, commit.out);
}

export const oneShotLimit = 400;

function oversized(ctx: Ctx, ran: RunResult, cwd: string): Worked | undefined {
  const lines = changedLines(cwd, `origin/${ctx.base}`);
  if (lines <= oneShotLimit) {
    return undefined;
  }
  const reason = `the one-shot is ${lines} lines, past ${oneShotLimit}`;
  record(ctx, {
    reason,
    log: ran.log,
    ok: true,
    outcome: 'oversized',
  });
  return moved(ctx, 'oversized', reason);
}

function finished(ctx: Ctx, ran: RunResult, outcome: Outcome): Worked {
  record(ctx, {
    outcome,
    log: ran.log,
    ok: true,
  });
  return moved(ctx, outcome);
}

function afterSettled(
  ctx: Ctx,
  ran: RunResult,
  artifact: string,
  cwd: string,
): Worked | undefined {
  if (artifact === 'build' && isSliced(ctx)) {
    return cutRest(ctx, ran, cwd) ?? finished(ctx, ran, 'sliced');
  }
  if (artifact === 'build') {
    return oversized(ctx, ran, cwd);
  }
  return artifact === 'slices' ? cutLeftover(ctx, ran, cwd) : undefined;
}

function settled(
  ctx: Ctx,
  ran: RunResult,
  artifact: string,
  cwd: string,
): Worked {
  const problem = formatProblem(artifact, ran.artifact);
  if (problem) {
    return recorded(ctx, {
      log: ran.log,
      ok: false,
      outcome: 'bad_artifact',
      reason: `artifact failed its format check: ${problem}`,
    });
  }
  const refused =
    artifact === 'build' ? committed(ctx, ran, cwd, isSliced(ctx)) : undefined;
  if (refused) {
    return refused;
  }
  settle(ctx.deps.store, ctx.workflow, ctx.item.id, trimmed(ran.artifact));
  if (artifact === 'build') {
    resolveFromBuild(ctx.deps.store, ctx.item.id, pushbacksOf(ran.artifact));
  }
  const isRevised =
    itemState(ctx.deps.store, ctx.workflow, ctx.item.id).proposed !== undefined;
  const stopped = isRevised ? undefined : afterSettled(ctx, ran, artifact, cwd);
  if (stopped) {
    return stopped;
  }
  return finished(ctx, ran, isRevised ? 'revise' : 'success');
}

export async function runStep(
  ctx: Ctx,
  step: string,
  artifact: string,
): Promise<Worked> {
  const { cfg, deps, item } = ctx;
  const seq = runCount(deps.store, item.id) + 1;
  const cwd = workdir(ctx, artifact, seq);
  const logDir = join(deps.stateDir, 'logs', String(item.id));
  mkdirSync(logDir, {
    recursive: true,
  });
  const ran = await deps.engine.run({
    cwd,
    step,
    allowHosts: cfg.allowHosts,
    brief: deps.briefs[step] ?? '',
    context: [
      contextFor(deps.store, item),
      ...(artifact === 'slices' ? sliceNotes(ctx) : []),
      ...(artifact === 'build' ? cutNotes(ctx) : []),
    ].join('\n'),
    logPath: join(logDir, `${seq}-${step}.jsonl`),
    maxTurns: runMaxTurns,
    schema: schemaFor(artifact) ?? {},
    timeoutMs: runTimeoutMs,
    ...([
      'build',
      'slices',
    ].includes(artifact)
      ? cutRequest(ctx)
      : {}),
  });
  if (itemState(deps.store, ctx.workflow, item.id).abandoned !== null) {
    return {
      step,
      itemId: item.id,
      outcome: 'recorded',
    };
  }
  return ran.result === 'success'
    ? settled(ctx, ran, artifact, cwd)
    : failed(ctx, ran);
}
