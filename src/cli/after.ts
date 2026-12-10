import { setAfter } from '../item/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './ctx.ts';
import { idOf, usage } from './ctx.ts';

export function afterCommand(ctx: Ctx): number {
  const [id, other] = ctx.args.map(idOf);
  if (ctx.args.length !== 2 || id === undefined || other === undefined) {
    return usage(ctx, 'after <id> <other id>');
  }
  setAfter(ctx.store, changeWorkflow, id, other);
  ctx.io.out(`#${id} after #${other}`);
  return 0;
}
