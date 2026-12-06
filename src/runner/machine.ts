import { join } from 'node:path';
import type { GateResult } from '../gates/index.ts';
import { runGates } from '../gates/index.ts';
import { createWorktree, diffStat, shipBranch } from '../git/index.ts';
import { settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { buildProof } from '../proof/index.ts';
import { moved, record, recorded, runCount } from './record.ts';
import { removeAllScratch } from './scratch.ts';
import type { Ctx, Worked } from './types.ts';

function branchOf(ctx: Ctx): string {
  return `igor/${ctx.item.id}`;
}

function whyGate(g: GateResult): string {
  return `${g.name} (${g.timedOut ? 'timed out' : `exit ${g.exitCode}`})`;
}

export function gatesStep(ctx: Ctx): Worked {
  const { cfg, deps, item, project } = ctx;
  const { path } = createWorktree(
    project.path,
    deps.stateDir,
    item.id,
    cfg.defaultBranch,
  );
  const seq = runCount(deps.store, item.id) + 1;
  const logDir = join(deps.stateDir, 'logs', String(item.id), `${seq}-gates`);
  const results = runGates(cfg, path, logDir);
  settle(deps.store, ctx.w, item.id, results);
  const passed = results.length > 0 && results.every((g) => g.ok);
  if (passed) {
    record(ctx, {
      ok: true,
      outcome: 'success',
    });
    return moved(ctx, 'success');
  }
  const reason = results
    .filter((g) => !g.ok)
    .map(whyGate)
    .join(', ');
  record(ctx, {
    reason,
    ok: true,
    outcome: 'fail',
  });
  return moved(ctx, 'fail', reason);
}

function gatesOf(value: unknown): GateResult[] {
  return (Array.isArray(value) ? value : []).filter(isRecord).map((g) => ({
    exitCode: typeof g.exitCode === 'number' ? g.exitCode : null,
    log: String(g.log ?? ''),
    name: String(g.name ?? ''),
    ok: g.ok === true,
    timedOut: g.timedOut === true,
  }));
}

export function proofStep(ctx: Ctx): Worked {
  const { cfg, deps, item, project } = ctx;
  const diff = diffStat(project.path, cfg.defaultBranch, branchOf(ctx));
  const proof = buildProof('low', gatesOf(item.artifacts.gates), diff);
  settle(deps.store, ctx.w, item.id, proof);
  record(ctx, {
    ok: true,
    outcome: 'success',
  });
  return moved(ctx, 'success');
}

export function shipStep(ctx: Ctx): Worked {
  const { cfg, deps, item, project } = ctx;
  if (cfg.ship === 'pr') {
    return recorded(ctx, {
      ok: false,
      outcome: 'refused',
      reason: 'ship "pr" opens a pull request, which arrives in plan 4',
    });
  }
  const shipped = shipBranch(
    project.path,
    deps.stateDir,
    branchOf(ctx),
    cfg.defaultBranch,
  );
  settle(deps.store, ctx.w, item.id, shipped);
  if (!shipped.ok) {
    record(ctx, {
      ok: true,
      outcome: 'fail',
      reason: shipped.output,
    });
    return moved(ctx, 'fail', shipped.output);
  }
  record(ctx, {
    ok: true,
    outcome: 'success',
  });
  removeAllScratch(project.path, deps.stateDir, item.id);
  return moved(ctx, 'success');
}
