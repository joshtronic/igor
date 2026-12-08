import { setAfter } from '../item/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './ctx.ts';
import { idOf, usage } from './ctx.ts';

export function afterCommand(c: Ctx): number {
  const [id, other] = c.args.map(idOf);
  if (c.args.length !== 2 || id === undefined || other === undefined) {
    return usage(c, 'after <id> <other id>');
  }
  setAfter(c.store, changeWorkflow, id, other);
  c.io.out(`#${id} after #${other}`);
  return 0;
}
