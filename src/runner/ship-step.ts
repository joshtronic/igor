import { mergePr, prChecks } from '../forge/index.ts';
import {
  branchOf,
  deleteBranch,
  headOf,
  removeWorktree,
  worktreeOf,
} from '../git/index.ts';
import { settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { behind } from './pr-step.ts';
import { moved, record, recorded } from './record.ts';
import { removeScratch } from './scratch.ts';
import type { Ctx, Worked } from './types.ts';

const checkWaitMs = 60 * 1000;

function bounce(ctx: Ctx, reason: string): Worked {
  record(ctx, {
    reason,
    ok: true,
    outcome: 'fail',
  });
  return moved(ctx, 'fail', reason);
}

function waiting(ctx: Ctx, n: number, bin: string): Worked | undefined {
  const checks = prChecks(bin, ctx.project.path, n);
  if (checks.state === 'pass') {
    return undefined;
  }
  if (checks.state === 'fail') {
    return bounce(ctx, `checks failed: ${checks.names.join(', ')}`);
  }
  if (checks.state === 'unknown') {
    return recorded(ctx, {
      ok: false,
      outcome: 'checks_unknown',
      reason: checks.out,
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

function cleanUp(ctx: Ctx): void {
  const { deps, item, project } = ctx;
  removeWorktree(project.path, worktreeOf(deps.stateDir, item.id));
  deleteBranch(project.path, branchOf(item));
  removeScratch(project.path, deps.stateDir, item.id);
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

export function shipStep(ctx: Ctx): Worked {
  const { deps, item, project } = ctx;
  const bin = deps.ghBin ?? 'gh';
  const branch = branchOf(item);
  const pr = prOf(ctx);
  const held = behind(ctx, branch) ?? waiting(ctx, pr.number, bin);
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
    return merged.refused
      ? bounce(ctx, merged.out)
      : recorded(ctx, {
          ok: false,
          outcome: 'merge_failed',
          reason: merged.out,
        });
  }
  cleanUp(ctx);
  settle(deps.store, ctx.w, item.id, {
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
