import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import {
  commitWork,
  conflictsLeft,
  createWorktree,
  fetchBase,
  rulesChanged,
  rulesRefusal,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { itemState, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { localRules } from '../project/index.ts';
import type { BuildPushbacks } from '../pushback/index.ts';
import { resolveFromBuild } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { cutNotes, cutRequest, cutRest, isSliced } from './build-cut.ts';
import { commitSiblings, siblingNotes, siblingsOf } from './group.ts';
import { modelFor, withMade, withSpent } from './made.ts';
import { failed, moved, record, recorded, runCount } from './record.ts';
import { failureNotes, hookFailed } from './retry-notes.ts';
import { formatProblem, schemaFor } from './schemas.ts';
import { isUntrimmed } from './trim.ts';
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

function workdir(ctx: Ctx): string {
  const { deps, item, project } = ctx;
  fetchBase(project.path, ctx.base);
  return createWorktree(project.path, deps.stateDir, item, `origin/${ctx.base}`)
    .path;
}

function committed(
  ctx: Ctx,
  ran: RunResult,
  cwd: string,
  sliced: boolean,
): Worked | undefined {
  const siblings = siblingsOf(ctx);
  const left = [
    ...conflictsLeft(cwd),
    ...siblings.flatMap((sibling) =>
      conflictsLeft(sibling.path).map((file) => `${sibling.name}/${file}`),
    ),
  ];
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
  const rules = rulesChanged(cwd);
  if (rules.length > 0) {
    return hookFailed(ctx, ran, rulesRefusal(rules));
  }
  const message = isRecord(ran.artifact) ? String(ran.artifact.commit) : '';
  const commit = commitWork(cwd, message);
  if (!commit.ok) {
    return hookFailed(ctx, ran, commit.out);
  }
  const refused = commitSiblings(siblings, message);
  return refused === undefined ? undefined : hookFailed(ctx, ran, refused);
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
  return artifact === 'build' && isSliced(ctx)
    ? (cutRest(ctx, ran, cwd) ?? finished(ctx, ran, 'sliced'))
    : undefined;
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
  if (artifact === 'build' && isUntrimmed(ctx, cwd)) {
    return finished(ctx, ran, 'nothing');
  }
  const isRevised =
    itemState(ctx.deps.store, ctx.workflow, ctx.item.id).proposed !== undefined;
  const stopped = isRevised ? undefined : afterSettled(ctx, ran, artifact, cwd);
  if (stopped) {
    return stopped;
  }
  return finished(ctx, ran, isRevised ? 'revise' : 'success');
}

function requestFor(
  ctx: Ctx,
  step: string,
  artifact: string,
  cwd: string,
  brief: string,
): RunRequest {
  const { cfg, deps, item } = ctx;
  const seq = runCount(deps.store, item.id) + 1;
  const logDir = join(deps.stateDir, 'logs', String(item.id));
  mkdirSync(logDir, {
    recursive: true,
  });
  const siblings = artifact === 'build' ? siblingsOf(ctx) : [];
  return {
    brief,
    cwd,
    step,
    allowHosts: cfg.allowHosts,
    context: [
      contextFor(deps.store, item),
      ...(artifact === 'build' ? cutNotes(ctx) : []),
      ...siblingNotes(siblings),
    ].join('\n'),
    logPath: join(logDir, `${seq}-${step}.jsonl`),
    maxTurns: runMaxTurns,
    schema: schemaFor(artifact) ?? {},
    timeoutMs: runTimeoutMs,
    ...modelFor(deps, 'build'),
    ...(artifact === 'build' ? cutRequest(ctx, siblings.length > 0) : {}),
    ...(siblings.length === 0
      ? {}
      : {
          dirs: siblings.map((s) => s.path),
        }),
  };
}

export async function runStep(
  ctx: Ctx,
  step: string,
  artifact: string,
): Promise<Worked> {
  const { cfg, deps, item } = ctx;
  const cwd = workdir(ctx);
  const brief = `${deps.briefs[step] ?? ''}${localRules(cfg.rulesFile)}`;
  const run = withMade(ctx, brief, cwd);
  const started = Date.now();
  const ran = await deps.engine.run(
    requestFor(ctx, step, artifact, cwd, brief),
  );
  if (itemState(deps.store, ctx.workflow, item.id).abandoned !== null) {
    return {
      step,
      itemId: item.id,
      outcome: 'recorded',
    };
  }
  const done = withSpent(run, started, ran);
  return ran.result === 'success'
    ? settled(done, ran, artifact, cwd)
    : failed(done, ran);
}
