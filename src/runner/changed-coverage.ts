import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addedLines, branchOf, worktreeOf } from '../git/index.ts';
import type { Covered } from '../proof/index.ts';
import { changedCoverage, hitsOf } from '../proof/index.ts';
import type { Ctx } from './types.ts';

export function changedCoverageOf(ctx: Ctx): Covered | string {
  const { cfg, deps, item, project } = ctx;
  if (cfg.coverage === undefined) {
    return 'no coverage report set';
  }
  const head = worktreeOf(deps.stateDir, item.id);
  const report = join(head, cfg.coverage);
  if (!existsSync(report)) {
    return `no report at ${cfg.coverage}`;
  }
  return changedCoverage(
    hitsOf(readFileSync(report, 'utf8'), head),
    addedLines(project.path, `origin/${ctx.base}`, branchOf(item)),
  );
}
