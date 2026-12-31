import { join } from 'node:path';
import type { GateResult } from '../gates/index.ts';
import { runGates } from '../gates/index.ts';
import {
  branchOf,
  createWorktree,
  diffStat,
  updateBranch,
} from '../git/index.ts';
import { settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { configDirOf } from '../machine/index.ts';
import type { ProjectConfig } from '../project/index.ts';
import { homeOf, mergeMessage, readConfig } from '../project/index.ts';
import { buildProof } from '../proof/index.ts';
import { changedCallersOf } from './changed-callers.ts';
import { changedClonesOf } from './changed-clones.ts';
import { changedCoverageOf } from './changed-coverage.ts';
import { changedSiblings, siblingGates } from './group.ts';
import { moved, record, recorded, runCount } from './record.ts';
import { partsRedGreen, passedOnBase, redGreen } from './red-green.ts';
import type { Ctx, Worked } from './types.ts';
import { visualOf } from './visual-proof.ts';

function whyGate(gate: GateResult): string {
  const why = gate.timedOut ? 'timed out' : `exit ${gate.exitCode}`;
  return `${gate.name} (${why})`;
}

type Place = {
  cfg: ProjectConfig;
  path: string;
  repo: string;
  name?: string;
};

function partsBehind(ctx: Ctx): Worked | undefined {
  for (const sibling of changedSiblings(ctx)) {
    const stopped = behindOn(ctx, sibling.main, {
      ...sibling,
      cfg: readConfig(sibling.repo, ctx.deps.configDir),
    });
    if (stopped) {
      return stopped;
    }
  }
  return undefined;
}

function behind(ctx: Ctx, path: string): Worked | undefined {
  const here = {
    path,
    cfg: ctx.cfg,
    repo: ctx.project.path,
  };
  for (const base of [
    ctx.base,
    ...(ctx.item.family?.merges ?? []),
  ]) {
    const stopped = behindOn(ctx, base, here);
    if (stopped) {
      return stopped;
    }
  }
  return partsBehind(ctx);
}

function behindOn(ctx: Ctx, base: string, at: Place): Worked | undefined {
  const who = at.name ? `${at.name}: ` : '';
  const message = mergeMessage(at.cfg, base);
  const updated = updateBranch(at.repo, at.path, base, message);
  if (updated.state === 'refused') {
    return recorded(ctx, {
      ok: false,
      outcome: 'merge_refused',
      reason:
        `${who}the commit hooks refused the merge message "${message}": `
        + `${updated.out}; edit "merge" in `
        + homeOf(at.repo, ctx.deps.configDir ?? configDirOf()).configFile,
    });
  }
  if (updated.state === 'failed') {
    return recorded(ctx, {
      ok: false,
      outcome: 'update_failed',
      reason: `${who}bringing the branch up to date failed: ${updated.out}`,
    });
  }
  if (updated.state !== 'conflicts') {
    return undefined;
  }
  const reason = `${who}conflicts with ${base} in ${updated.files.join(', ')}`;
  record(ctx, {
    reason,
    conflicts: {
      base,
      files: at.name
        ? updated.files.map((file) => join(at.path, file))
        : updated.files,
    },
    ok: true,
    outcome: 'fail',
  });
  return moved(ctx, 'fail', reason);
}

export function gatesStep(ctx: Ctx): Worked {
  const { cfg, deps, item, project } = ctx;
  const { path } = createWorktree(
    project.path,
    deps.stateDir,
    item,
    `origin/${ctx.base}`,
  );
  const stopped = behind(ctx, path);
  if (stopped) {
    return stopped;
  }
  const seq = runCount(deps.store, item.id) + 1;
  const logDir = join(deps.stateDir, 'logs', String(item.id), `${seq}-gates`);
  const results = [
    ...runGates(cfg, path, logDir),
    ...siblingGates(ctx, logDir),
  ];
  settle(deps.store, ctx.workflow, item.id, results);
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

export async function proofStep(ctx: Ctx): Promise<Worked> {
  const { deps, item, project } = ctx;
  const diff = diffStat(project.path, `origin/${ctx.base}`, branchOf(item));
  const seq = runCount(deps.store, item.id) + 1;
  const logDir = join(deps.stateDir, 'logs', String(item.id), `${seq}-proof`);
  const proven = redGreen(ctx, logDir);
  const parts = partsRedGreen(ctx, logDir);
  const proof = buildProof('low', gatesOf(item.artifacts.gates), diff, proven);
  const visual = await visualOf(ctx, logDir);
  settle(deps.store, ctx.workflow, item.id, {
    ...proof,
    ...(visual === undefined
      ? {}
      : {
          visual,
        }),
    callers: changedCallersOf(ctx),
    clones: changedClonesOf(ctx),
    coverage: changedCoverageOf(ctx),
    ...(Object.keys(parts).length === 0
      ? {}
      : {
          parts,
        }),
  });
  const reason = passedOnBase(proven, parts);
  const outcome = reason === undefined ? 'success' : 'fail';
  record(ctx, {
    outcome,
    ok: true,
    ...(reason === undefined
      ? {}
      : {
          reason,
        }),
  });
  return moved(ctx, outcome, reason);
}
