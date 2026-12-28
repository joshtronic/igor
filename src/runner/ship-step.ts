import { mergePr, prChecks } from '../forge/index.ts';
import { branchOf, fetchBase, hasBase, headOf } from '../git/index.ts';
import { settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Part } from './group.ts';
import { cleanUpSpots, partsOf, spotsOf } from './group.ts';
import { behind } from './pr-step.ts';
import { moved, record, recorded, waitOnBelow } from './record.ts';
import { cleanUpItem } from './scratch.ts';
import type { Ctx, Worked } from './types.ts';

const checkWaitMs = 60 * 1_000;

function bounce(ctx: Ctx, reason: string): Worked {
  record(ctx, {
    reason,
    ok: true,
    outcome: 'fail',
  });
  return moved(ctx, 'fail', reason);
}

function waiting(
  ctx: Ctx,
  prNumber: number,
  bin: string,
  part?: Part,
): Worked | undefined {
  const checks = prChecks(bin, part?.repo ?? ctx.project.path, prNumber);
  const who = part ? `${part.name}: ` : '';
  if (checks.state === 'pass') {
    return undefined;
  }
  if (checks.state === 'fail') {
    return bounce(ctx, `${who}checks failed: ${checks.names.join(', ')}`);
  }
  if (checks.state === 'unknown') {
    return recorded(ctx, {
      ok: false,
      outcome: 'checks_unknown',
      reason: `${who}${checks.out}`,
    });
  }
  return recorded(ctx, {
    note: 'waiting on checks',
    ok: false,
    outcome: 'checks_pending',
    reason: 'waiting on checks',
    waitUntil: new Date(ctx.now.getTime() + checkWaitMs).toISOString(),
  });
}

function failedMerge(ctx: Ctx, isRefused: boolean, out: string): Worked {
  return isRefused
    ? bounce(ctx, out)
    : recorded(ctx, {
        ok: false,
        outcome: 'merge_failed',
        reason: out,
      });
}

function prOf(ctx: Ctx): {
  number: number;
  url: string;
} {
  const pr = ctx.item.artifacts.pr;
  return {
    number: isRecord(pr) ? Number(pr.number) : 0,
    url: isRecord(pr) ? String(pr.url) : '',
  };
}

function partsBehind(ctx: Ctx, parts: Part[]): Worked | undefined {
  const branch = branchOf(ctx.item);
  const stale = parts.find((part) => {
    fetchBase(part.repo, part.main);
    return !hasBase(part.repo, branch, part.main);
  });
  if (!stale) {
    return undefined;
  }
  const reason = `${stale.name}: ${stale.main} moved; bringing it up to date`;
  record(ctx, {
    reason,
    ok: true,
    outcome: 'behind',
  });
  return moved(ctx, 'behind', reason);
}

function partsWaiting(
  ctx: Ctx,
  bin: string,
  parts: Part[],
): Worked | undefined {
  for (const part of parts) {
    const held = waiting(ctx, part.number, bin, part);
    if (held) {
      return held;
    }
  }
  return undefined;
}

function unmerged(ctx: Ctx, bin: string, parts: Part[]): Worked | undefined {
  const ship = ctx.item.artifacts.ship;
  const done = isRecord(ship) && Array.isArray(ship.merged) ? ship.merged : [];
  const branch = branchOf(ctx.item);
  for (const part of parts.filter((p) => !done.includes(p.name))) {
    const merged = mergePr(
      bin,
      part.repo,
      part.number,
      headOf(part.repo, branch),
    );
    if (!merged.ok) {
      return failedMerge(ctx, merged.refused, `${part.name}: ${merged.out}`);
    }
    done.push(part.name);
    settle(ctx.deps.store, ctx.workflow, ctx.item.id, {
      merged: done,
    });
  }
  return undefined;
}

export function shipStep(ctx: Ctx): Worked {
  const { deps, item, project } = ctx;
  const bin = deps.ghBin ?? 'gh';
  const branch = branchOf(item);
  const pr = prOf(ctx);
  const parts = partsOf(ctx);
  const held =
    waitOnBelow(ctx, (b) => b.step === 'done', ' to merge')
    ?? behind(ctx, branch)
    ?? partsBehind(ctx, parts)
    ?? partsWaiting(ctx, bin, parts)
    ?? waiting(ctx, pr.number, bin)
    ?? unmerged(ctx, bin, parts);
  if (held) {
    return held;
  }
  const merged = mergePr(
    bin,
    project.path,
    pr.number,
    headOf(project.path, branch),
  );
  if (!merged.ok) {
    return failedMerge(ctx, merged.refused, merged.out);
  }
  cleanUpItem(project.path, deps.stateDir, item);
  cleanUpSpots(spotsOf(deps.store, deps.stateDir, item), item);
  settle(deps.store, ctx.workflow, item.id, {
    ...pr,
    ...(merged.sha === undefined
      ? {}
      : {
          sha: merged.sha,
        }),
  });
  record(ctx, {
    ok: true,
    outcome: 'success',
  });
  return moved(ctx, 'success');
}
