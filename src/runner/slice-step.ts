import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import {
  branchOf,
  gitOutput,
  hasRemoteBranch,
  pushRef,
  worktreeOf,
} from '../git/index.ts';
import { childrenOf, featureBranchOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { cutSlice } from './cut.ts';
import { recorded } from './record.ts';
import { hookFailed } from './retry-notes.ts';
import type { Ctx, Worked } from './types.ts';

const sliceTimeoutMs = 2 * 60 * 60 * 1_000;

const sliceMaxTurns = 200;

export function referenceOf(ctx: Ctx): string {
  return join(
    ctx.deps.stateDir,
    'items',
    String(ctx.item.id),
    'reference.diff',
  );
}

function slicesDir(ctx: Ctx): string {
  return `${worktreeOf(ctx.deps.stateDir, ctx.item.id)}-slices`;
}

function writeReference(ctx: Ctx): void {
  const file = referenceOf(ctx);
  mkdirSync(join(file, '..'), {
    recursive: true,
  });
  const oneShot = worktreeOf(ctx.deps.stateDir, ctx.item.id);
  const diff = gitOutput(oneShot, [
    'diff',
    `origin/${ctx.base}`,
    'HEAD',
  ]);
  writeFileSync(file, diff ?? '');
}

export function prepareSlicing(ctx: Ctx): string {
  const { project } = ctx;
  writeReference(ctx);
  const feature = featureBranchOf(ctx.item);
  if (!hasRemoteBranch(project.path, feature)) {
    pushRef(project.path, `refs/remotes/origin/${ctx.base}`, feature);
  }
  const dir = slicesDir(ctx);
  if (!existsSync(dir)) {
    gitOutput(project.path, [
      'worktree',
      'add',
      '-q',
      '-b',
      `${branchOf(ctx.item)}-slices`,
      dir,
      `origin/${ctx.base}`,
    ]);
  }
  return dir;
}

export function cutRequest(ctx: Ctx): Partial<RunRequest> {
  const igor = ctx.deps.self ?? 'igor';
  return {
    cut: {
      command: `${igor} hook --item ${ctx.item.id} --base ${ctx.base}`,
    },
    maxTurns: sliceMaxTurns,
    timeoutMs: sliceTimeoutMs,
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

export function sliceNotes(ctx: Ctx): string[] {
  return [
    '',
    `The one-shot's diff, your reference: ${referenceOf(ctx)}`,
    ...cutNotes(ctx),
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

export function cutLeftover(
  ctx: Ctx,
  ran: RunResult,
  cwd: string,
): Worked | undefined {
  const refused = cutRest(ctx, ran, cwd);
  if (refused || isSliced(ctx)) {
    return refused;
  }
  return recorded(ctx, {
    log: ran.log,
    ok: false,
    outcome: 'no_slices',
    reason: 'the slice build cut no slices',
  });
}
