import type { PrRequest } from '../forge/index.ts';
import { forgeNames, openPr, prBody } from '../forge/index.ts';
import { branchOf, fetchBase, hasBase, pushBranch } from '../git/index.ts';
import { childrenOf, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Linked } from './group-pr.ts';
import { openParts, partsList } from './group-pr.ts';
import { evidencePr } from './pr-evidence.ts';
import {
  moved,
  record,
  recorded,
  waitOnBelow,
  waitOnCutting,
} from './record.ts';
import type { Ctx, Worked } from './types.ts';

function stopped(ctx: Ctx, outcome: string, reason: string): Worked {
  return recorded(ctx, {
    outcome,
    reason,
    ok: false,
  });
}

export function behind(ctx: Ctx, branch: string): Worked | undefined {
  const { project } = ctx;
  const fetched = fetchBase(project.path, ctx.base);
  if (!fetched.ok) {
    return stopped(ctx, 'update_failed', fetched.out);
  }
  if (hasBase(project.path, branch, ctx.base)) {
    return undefined;
  }
  const reason = `${ctx.base} moved; bringing the branch up to date`;
  record(ctx, {
    reason,
    ok: true,
    outcome: 'behind',
  });
  return moved(ctx, 'behind', reason);
}

export function isStillApproved(ctx: Ctx): boolean {
  const moves = ctx.deps.store
    .events({
      itemId: ctx.item.id,
    })
    .filter((e) => e.type === 'item.moved')
    .map((e) => (isRecord(e.data) ? e.data : {}));
  const approval = moves.findLastIndex(
    (m) => m.from === 'review' && m.outcome === 'approve',
  );
  return (
    approval >= 0 && !moves.slice(approval).some((m) => m.from === 'build')
  );
}

export function prTitle(ctx: Ctx): string {
  const { item } = ctx;
  const family = item.family;
  if (typeof family?.slice !== 'number') {
    return item.title;
  }
  const count = childrenOf(ctx.deps.store, ctx.workflow, family.parent).filter(
    (c) => typeof c.family?.slice === 'number',
  ).length;
  return `${item.title} (${family.slice}/${count})`;
}

export function openSettled(
  ctx: Ctx,
  req: PrRequest,
  parts: Linked[] = [],
): number | Worked {
  const { deps, item, project } = ctx;
  const pr = openPr(deps.ghBin ?? 'gh', project.path, req);
  if (!pr.ok) {
    return stopped(ctx, 'pr_failed', pr.out);
  }
  settle(deps.store, ctx.workflow, item.id, {
    number: pr.number,
    url: pr.url,
    ...(parts.length === 0
      ? {}
      : {
          repos: parts,
        }),
  });
  return pr.number;
}

export function prStep(ctx: Ctx): Worked {
  const { cfg, item, project } = ctx;
  if (cfg.forge !== 'github') {
    const name = forgeNames[cfg.forge];
    return stopped(ctx, 'refused', `${name} isn't supported yet`);
  }
  const branch = branchOf(item);
  const stale =
    waitOnBelow(ctx, (b) => b.artifacts.pr !== undefined, "'s PR")
    ?? waitOnCutting(ctx)
    ?? behind(ctx, branch);
  if (stale) {
    return stale;
  }
  const parts = openParts(ctx);
  if (!Array.isArray(parts)) {
    return parts;
  }
  if (cfg.evidence && cfg.bodyCheck) {
    return evidencePr(ctx, branch, parts);
  }
  const pushed = pushBranch(project.path, branch);
  if (!pushed.ok) {
    return stopped(ctx, 'push_failed', pushed.out);
  }
  const pr = openSettled(
    ctx,
    {
      branch,
      base: ctx.base,
      body: `${partsList(parts)}${prBody(item.id, item.artifacts)}`,
      title: prTitle(ctx),
    },
    parts,
  );
  if (typeof pr !== 'number') {
    return pr;
  }
  const outcome = isStillApproved(ctx) ? 'approved' : 'success';
  record(ctx, {
    outcome,
    ok: true,
  });
  return moved(ctx, outcome);
}
