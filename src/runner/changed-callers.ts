import type { Callers } from '../git/index.ts';
import {
  branchOf,
  callersIn,
  changedFunctions,
  worktreeOf,
} from '../git/index.ts';
import type { Ctx } from './types.ts';

export function changedCallersOf(ctx: Ctx): Callers[] {
  const { deps, item, project } = ctx;
  return callersIn(
    worktreeOf(deps.stateDir, item.id),
    changedFunctions(project.path, `origin/${ctx.base}`, branchOf(item)),
  );
}
