import { existsSync } from 'node:fs';
import { mergePr, prChecks } from '../forge/index.ts';
import {
  branchAt,
  branchOf,
  fetchBase,
  fetchBranch,
  gitOutput,
  hasBase,
  headOf,
  pushRef,
  removeWorktree,
  updateBranch,
  worktreeOf,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { childrenOf, createChild, featureBranchOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { mergeMessage } from '../project/index.ts';
import { movesOf, openSettled } from './pr-step.ts';
import { moved, record, recorded } from './record.ts';
import { cleanUpItem } from './scratch.ts';
import { hasTrim, trimChild } from './trim.ts';
import type { Ctx, Worked } from './types.ts';

const featureWaitMs = 60 * 1_000;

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
  const label = isRecord(pr) ? `#${String(pr.number)}` : '(no PR)';
  return `- ${label} ${child.title}`;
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
  removeWorktree(project.path, `${worktreeOf(deps.stateDir, item.id)}-feature`);
}

function merged(ctx: Ctx, prNumber: number, branch: string): Worked {
  const { deps, project } = ctx;
  fetchBranch(project.path, branch);
  const head = headOf(project.path, `origin/${branch}`);
  const done = mergePr(deps.ghBin ?? 'gh', project.path, prNumber, head);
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

function isLandApproved(ctx: Ctx): boolean {
  return movesOf(ctx).some((m) => m.from === 'land' && m.outcome === 'approve');
}

function green(ctx: Ctx): Worked {
  record(ctx, {
    ok: true,
    outcome: 'green',
  });
  return moved(ctx, 'green');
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
  return isLandApproved(ctx) ? merged(ctx, pr, branch) : green(ctx);
}

function syncChild(ctx: Ctx, files: string[]): Worked {
  const { cfg, deps, item, project } = ctx;
  const main = cfg.defaultBranch;
  const feature = featureBranchOf(item);
  const syncs = childrenOf(deps.store, ctx.workflow, item.id).filter(
    (c) => c.family?.slice === null && c.family.trim !== true,
  );
  const branch = `${branchOf(item)}-sync-${syncs.length + 1}`;
  branchAt(project.path, branch, `origin/${feature}`);
  const where = files.join(', ');
  const id = createChild(deps.store, ctx.workflow, {
    branch,
    base: feature,
    merges: [
      main,
    ],
    parent: item.id,
    slice: null,
    step: 'gates',
    summary: `Merges ${main} into the feature branch, conflicting in ${where}.`,
    title: `chore: merge ${main} into the feature`,
  });
  return wait(
    ctx,
    'conflicts',
    `conflicts with ${main} in ${files.join(', ')}; #${id} resolves them`,
  );
}

function featureTree(ctx: Ctx, feature: string): string {
  const dir = `${worktreeOf(ctx.deps.stateDir, ctx.item.id)}-feature`;
  const at = `origin/${feature}`;
  if (existsSync(dir)) {
    gitOutput(dir, [
      'checkout',
      '-q',
      '--detach',
      at,
    ]);
  } else {
    gitOutput(ctx.project.path, [
      'worktree',
      'add',
      '-q',
      '--detach',
      dir,
      at,
    ]);
  }
  return dir;
}

function keepCurrent(ctx: Ctx, children: ItemState[]): Worked | undefined {
  const { cfg, item, project } = ctx;
  const main = cfg.defaultBranch;
  const feature = featureBranchOf(item);
  const isSyncing = children.some(
    (c) =>
      c.family?.slice === null && c.family.trim !== true && c.step !== 'done',
  );
  fetchBase(project.path, main);
  fetchBranch(project.path, feature);
  if (isSyncing || hasBase(project.path, `origin/${feature}`, main)) {
    return undefined;
  }
  const dir = featureTree(ctx, feature);
  const updated = updateBranch(
    project.path,
    dir,
    main,
    mergeMessage(cfg, main),
  );
  if (updated.state === 'conflicts') {
    gitOutput(dir, [
      'merge',
      '--abort',
    ]);
    return syncChild(ctx, updated.files);
  }
  if ('out' in updated) {
    return stop(ctx, 'update_failed', updated.out);
  }
  const pushed = pushRef(dir, 'HEAD', feature);
  return pushed.ok ? undefined : stop(ctx, 'push_failed', pushed.out);
}

export function featureStep(ctx: Ctx): Worked {
  const children = childrenOf(ctx.deps.store, ctx.workflow, ctx.item.id);
  const stale = keepCurrent(ctx, children);
  if (stale) {
    return stale;
  }
  const open = children.filter(
    (c) => c.step !== 'done' && c.abandoned === null,
  );
  const merged = `${children.length - open.length} of ${children.length}`;
  const [trim] = open.filter((c) => c.family?.trim === true);
  if (open.length > 0) {
    const why =
      trim && open.length === 1
        ? `#${trim.id} is trimming the feature`
        : `${merged} slices merged`;
    return wait(ctx, 'slices_open', why);
  }
  if (!hasTrim(ctx)) {
    const id = trimChild(ctx);
    return wait(
      ctx,
      'trimming',
      `every slice merged; #${id} trims the feature`,
    );
  }
  return landed(ctx, children);
}
