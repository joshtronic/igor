import { statsReport } from '../stats/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

export function stats(ctx: Ctx): number {
  if (ctx.args.length > 0) {
    return usage(ctx, 'stats');
  }
  for (const each of statsReport(ctx.store.events(), new Date())) {
    ctx.io.out(each);
  }
  return 0;
}
