import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RunResult } from '../engine/index.ts';
import {
  changedFiles,
  changedLines,
  commitWork,
  conflictsLeft,
  createWorktree,
  keepOnly,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { itemState, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { BuildPushbacks } from '../pushback/index.ts';
import { resolveFromBuild } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import { failed, moved, record, recorded, runCount, runsOf } from './record.ts';
import { failureNotes, hookFailed } from './retry-notes.ts';
import { formatProblem, schemaFor } from './schemas.ts';
import { scratchWorktree } from './scratch.ts';
import { splitNotes } from './split-notes.ts';
import type { Ctx, Worked } from './types.ts';

const summaryCap = 600;

const runTimeoutMs = 30 * 60 * 1000;

const runMaxTurns = 60;

function ideaOf(s: Store, itemId: number): string {
  const created = s
    .events({
      itemId,
    })
    .find((e) => e.type === 'item.created');
  const idea = isRecord(created?.data) ? created.data.idea : undefined;
  return typeof idea === 'string' ? idea : '';
}

export function contextFor(s: Store, item: ItemState): string {
  const spec = item.artifacts.spec;
  const open = item.openPushbacks.map(
    (p) => `- #${p.id} at ${p.step}: ${p.note}`,
  );
  return [
    `Item #${item.id}: ${item.title}`,
    '',
    'The idea:',
    ideaOf(s, item.id),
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
    ...failureNotes(s, item),
    ...splitNotes(s, item),
  ].join('\n');
}

function capped(artifact: unknown): unknown {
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
  const { cfg, deps, item, project } = ctx;
  const base = `origin/${cfg.defaultBranch}`;
  return artifact === 'spec'
    ? scratchWorktree(project.path, deps.stateDir, item.id, seq, base)
    : startFromProbe(
        ctx,
        createWorktree(project.path, deps.stateDir, item, base).path,
        base,
      );
}

function startFromProbe(ctx: Ctx, path: string, base: string): string {
  const last = runsOf(ctx.deps.store, ctx.item.id, 'build').at(-1);
  const spec = ctx.item.artifacts.spec;
  const files = isRecord(spec) && Array.isArray(spec.files) ? spec.files : [];
  if (last?.outcome === 'capped' && files.length > 0) {
    keepOnly(path, base, files.map(String));
  }
  return path;
}

function committed(ctx: Ctx, ran: RunResult, cwd: string): Worked | undefined {
  const left = conflictsLeft(cwd);
  if (left.length > 0) {
    return recorded(ctx, {
      log: ran.log,
      ok: false,
      outcome: 'conflicts_left',
      reason: `conflict markers left in ${left.join(', ')}`,
    });
  }
  const message = isRecord(ran.artifact) ? String(ran.artifact.commit) : '';
  const commit = commitWork(cwd, message);
  return commit.ok ? undefined : hookFailed(ctx, ran, commit.out);
}

const capLines = 400;

function isFirstBuild(ctx: Ctx): boolean {
  return !ctx.deps.store
    .events({
      itemId: ctx.item.id,
    })
    .some(
      (e) =>
        e.type === 'run.recorded'
        && isRecord(e.data)
        && e.data.step === 'build',
    );
}

function tooBig(ctx: Ctx, ran: RunResult, cwd: string): Worked | undefined {
  const base = `origin/${ctx.cfg.defaultBranch}`;
  if (changedLines(cwd, base) <= capLines) {
    return undefined;
  }
  if (!isFirstBuild(ctx)) {
    return recorded(ctx, {
      log: ran.log,
      ok: false,
      outcome: 'too_big',
      reason: `the build passed ${capLines} lines`,
    });
  }
  settle(ctx.deps.store, ctx.w, ctx.item.id, capped(ran.artifact));
  record(ctx, {
    files: changedFiles(cwd, base),
    log: ran.log,
    ok: true,
    outcome: 'capped',
  });
  return moved(ctx, 'capped');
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
    artifact === 'build'
      ? (committed(ctx, ran, cwd) ?? tooBig(ctx, ran, cwd))
      : undefined;
  if (refused) {
    return refused;
  }
  settle(ctx.deps.store, ctx.w, ctx.item.id, capped(ran.artifact));
  if (artifact === 'build') {
    resolveFromBuild(ctx.deps.store, ctx.item.id, pushbacksOf(ran.artifact));
  }
  const outcome =
    itemState(ctx.deps.store, ctx.w, ctx.item.id).proposed === undefined
      ? 'success'
      : 'revise';
  record(ctx, {
    outcome,
    log: ran.log,
    ok: true,
  });
  return moved(ctx, outcome);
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
    ...(artifact === 'build'
      ? {
          cap: {
            base: `origin/${cfg.defaultBranch}`,
            lines: capLines,
          },
        }
      : {}),
    context: contextFor(deps.store, item),
    logPath: join(logDir, `${seq}-${step}.jsonl`),
    maxTurns: runMaxTurns,
    schema: schemaFor(artifact) ?? {},
    timeoutMs: runTimeoutMs,
  });
  if (itemState(deps.store, ctx.w, item.id).abandoned !== null) {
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
