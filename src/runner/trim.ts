import { branchAt, branchOf, diffStat } from '../git/index.ts';
import { childrenOf, createChild, featureBranchOf } from '../item/index.ts';
import { cleanUpItem } from './scratch.ts';
import type { Ctx } from './types.ts';

function briefOf(main: string): string {
  return [
    'Trim this feature before it lands. Every slice has merged into this',
    `branch; read the whole feature with \`git diff origin/${main}...HEAD\`.`,
    'Delete what it does not need and simplify what it added: dead code,',
    'code two slices both wrote, helpers used once, options no caller sets.',
    'Keep its behavior, and keep its tests passing. Add nothing new.',
    'Touch only code this feature added or changed.',
    'If nothing is worth trimming, change nothing.',
  ].join('\n');
}

export function trimChild(ctx: Ctx): number {
  const { cfg, deps, item, project } = ctx;
  const branch = `${branchOf(item)}-trim`;
  branchAt(project.path, branch, `origin/${featureBranchOf(item)}`);
  return createChild(deps.store, ctx.workflow, {
    branch,
    base: featureBranchOf(item),
    merges: [],
    parent: item.id,
    slice: null,
    step: 'build',
    summary: briefOf(cfg.defaultBranch),
    title: 'refactor: trim the feature',
    trim: true,
  });
}

export function hasTrim(ctx: Ctx): boolean {
  return childrenOf(ctx.deps.store, ctx.workflow, ctx.item.id).some(
    (c) => c.family?.trim === true,
  );
}

export function isUntrimmed(ctx: Ctx, cwd: string): boolean {
  const { deps, item, project } = ctx;
  if (
    item.family?.trim !== true
    || diffStat(cwd, `origin/${ctx.base}`, 'HEAD').files > 0
  ) {
    return false;
  }
  cleanUpItem(project.path, deps.stateDir, item);
  return true;
}
