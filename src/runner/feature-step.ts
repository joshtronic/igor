import { mergePr, prChecks } from '../forge/index.ts';
import {
  branchOf,
  deleteBranch,
  fetchBranch,
  headOf,
  removeWorktree,
  worktreeOf,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { childrenOf, featureBranchOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { openSettled } from './pr-step.ts';
import { moved, record, recorded } from './record.ts';
import { cleanUpItem } from './scratch.ts';
import type { Ctx, Worked } from './types.ts';

const featureWaitMs = 60 * 1000;

function wait(ctx: Ctx, outcome: string, reason: string): Worked {
  return recorded(ctx, {
    outcome,
    reason,
    note: reason,
    ok: false,
    waitUntil: new Date(ctx.now.getTime() + featureWaitMs).toISOString(),
  });
}

function stop(ctx: Ctx, outcome: string, reason: string): Worked {
  return recorded(ctx, {
    outcome,
    reason,
    ok: false,
  });
}

function prLine(child: ItemState): string {
  const pr = child.artifacts.pr;
  const n = isRecord(pr) ? `#${String(pr.number)}` : '(no PR)';
  return `- ${n} ${child.title}`;
}

function bodyOf(ctx: Ctx, children: ItemState[]): string {
  return [
    'Every slice below was reviewed and merged on its own PR into this',
    'branch; this PR lands them together.',
    '',
    ...children.map(prLine),
    '',
    `Opened by Igor for item #${ctx.item.id}.`,
    '',
  ].join('\n');
}

function cleanUp(ctx: Ctx): void {
  const { deps, item, project } = ctx;
  cleanUpItem(project.path, deps.stateDir, item);
  removeWorktree(project.path, `${worktreeOf(deps.stateDir, item.id)}-slices`);
  deleteBranch(project.path, `${branchOf(item)}-slices`);
}

function merged(ctx: Ctx, n: number, branch: string): Worked {
  const { deps, project } = ctx;
  fetchBranch(project.path, branch);
  const head = headOf(project.path, `origin/${branch}`);
  const done = mergePr(deps.ghBin ?? 'gh', project.path, n, head);
  if (!done.ok) {
    return stop(ctx, 'merge_failed', done.out);
  }
  cleanUp(ctx);
  record(ctx, {
    ok: true,
    outcome: 'success',
  });
  return moved(ctx, 'success');
}

function landed(ctx: Ctx, children: ItemState[]): Worked {
  const { cfg, deps, item, project } = ctx;
  const bin = deps.ghBin ?? 'gh';
  const branch = featureBranchOf(item);
  const pr = openSettled(ctx, {
    branch,
    base: cfg.defaultBranch,
    body: bodyOf(ctx, children),
    title: item.title,
  });
  if (typeof pr !== 'number') {
    return pr;
  }
  const checks = prChecks(bin, project.path, pr);
  if (checks.state === 'pending') {
    return wait(ctx, 'checks_pending', 'waiting on checks');
  }
  if (checks.state === 'fail') {
    const names = checks.names.join(', ');
    return stop(
      ctx,
      'feature_checks',
      `checks failed on the feature PR: ${names}`,
    );
  }
  if (checks.state === 'unknown') {
    return stop(ctx, 'checks_unknown', checks.out);
  }
  return merged(ctx, pr, branch);
}

export function featureStep(ctx: Ctx): Worked {
  const children = childrenOf(ctx.deps.store, ctx.w, ctx.item.id);
  const open = children.filter(
    (c) => c.step !== 'done' && c.abandoned === null,
  );
  return open.length > 0
    ? wait(ctx, 'slices_open', `waiting on ${open.length} open slices`)
    : landed(ctx, children);
}
