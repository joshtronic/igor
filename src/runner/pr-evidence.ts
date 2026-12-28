import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { evidenceBody, openPr, prChecks } from '../forge/index.ts';
import { headOf, pushBranch } from '../git/index.ts';
import { itemState, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Linked } from './group-pr.ts';
import { partsList } from './group-pr.ts';
import { isStillApproved, openSettled, prTitle } from './pr-step.ts';
import { moved, record, recorded } from './record.ts';
import type { Ctx, Worked } from './types.ts';

const placeholder = '⏳ Evidence and CI are running.';

const ciWaitMs = 60 * 1_000;

function stopped(ctx: Ctx, outcome: string, reason: string): Worked {
  return recorded(ctx, {
    outcome,
    reason,
    ok: false,
  });
}

function introOf(ctx: Ctx): string {
  const { spec, build } = ctx.item.artifacts;
  const goal = isRecord(spec) ? spec.goal : undefined;
  const summary = isRecord(build) ? build.summary : undefined;
  return [
    goal,
    summary,
  ]
    .filter((x): x is string => typeof x === 'string')
    .join('\n\n');
}

function ciLines(names: string[], sha: string, url: string): string {
  return names.length === 0
    ? `✅ no checks reported on \`${sha}\``
    : names
        .map((n) => `✅ \`${n}\` pass on \`${sha}\`: ${url}/checks`)
        .join('\n');
}

function scratchFor(ctx: Ctx): string {
  const dir = join(ctx.deps.stateDir, 'scratch', String(ctx.item.id));
  mkdirSync(dir, {
    recursive: true,
  });
  return mkdtempSync(join(dir, 'body-'));
}

function prOf(ctx: Ctx): unknown {
  return itemState(ctx.deps.store, ctx.workflow, ctx.item.id).artifacts.pr;
}

function opened(
  ctx: Ctx,
  branch: string,
  head: string,
  parts: Linked[],
): number | Worked {
  const known = ctx.item.artifacts.pr;
  if (isRecord(known) && known.head === head) {
    return Number(known.number);
  }
  const prNumber = openSettled(
    ctx,
    {
      branch,
      base: ctx.base,
      body: placeholder,
      title: prTitle(ctx),
    },
    parts,
  );
  if (typeof prNumber === 'number') {
    const pr = prOf(ctx);
    settle(ctx.deps.store, ctx.workflow, ctx.item.id, {
      ...(isRecord(pr) ? pr : {}),
      head,
      number: prNumber,
    });
  }
  return prNumber;
}

function published(
  ctx: Ctx,
  branch: string,
  names: string[],
  parts: Linked[],
): Worked {
  const { cfg, deps, project } = ctx;
  const sha = headOf(project.path, branch).slice(0, 7);
  const pr = prOf(ctx);
  const url = isRecord(pr) ? String(pr.url) : '';
  const made = evidenceBody(
    {
      bodyCheck: cfg.bodyCheck ?? [],
      evidence: cfg.evidence ?? [],
    },
    {
      sha,
      base: ctx.base,
      ci: ciLines(names, sha, url),
      head: branch,
      intro: `${partsList(parts)}${introOf(ctx)}`,
      repo: project.path,
      scratch: scratchFor(ctx),
      tooling: cfg.defaultBranch,
    },
  );
  if (!made.ok) {
    return stopped(ctx, 'body_refused', made.out);
  }
  const edited = openPr(deps.ghBin ?? 'gh', project.path, {
    branch,
    base: ctx.base,
    body: made.body,
    title: prTitle(ctx),
  });
  if (!edited.ok) {
    return stopped(ctx, 'pr_failed', edited.out);
  }
  const outcome = isStillApproved(ctx) ? 'approved' : 'success';
  record(ctx, {
    outcome,
    ok: true,
  });
  return moved(ctx, outcome);
}

export function evidencePr(ctx: Ctx, branch: string, parts: Linked[]): Worked {
  const { deps, project } = ctx;
  const pushed = pushBranch(project.path, branch);
  if (!pushed.ok) {
    return stopped(ctx, 'push_failed', pushed.out);
  }
  const head = headOf(project.path, branch);
  const prNumber = opened(ctx, branch, head, parts);
  if (typeof prNumber !== 'number') {
    return prNumber;
  }
  const checks = prChecks(deps.ghBin ?? 'gh', project.path, prNumber);
  if (checks.state === 'pending') {
    return recorded(ctx, {
      note: 'waiting on CI',
      ok: false,
      outcome: 'checks_pending',
      reason: 'waiting on CI',
      waitUntil: new Date(ctx.now.getTime() + ciWaitMs).toISOString(),
    });
  }
  if (checks.state === 'fail') {
    const reason = `checks failed: ${checks.names.join(', ')}`;
    record(ctx, {
      reason,
      ok: true,
      outcome: 'fail',
    });
    return moved(ctx, 'fail', reason);
  }
  return checks.state === 'unknown'
    ? stopped(ctx, 'checks_unknown', checks.out)
    : published(ctx, branch, checks.names, parts);
}
