import { basename } from 'node:path';
import { headlessStep, itemState } from '../item/index.ts';
import { isWorkerUp } from '../runner/index.ts';
import { followLog, logFor } from '../watch/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './ctx.ts';
import { idOf, usage } from './ctx.ts';

const workflow = changeWorkflow;

export async function watch(ctx: Ctx): Promise<number> {
  const id = idOf(ctx.args[0]);
  if (id === undefined) {
    return usage(ctx, 'watch <id>');
  }
  const { stateDir } = ctx.env;
  const item = itemState(ctx.store, workflow, id);
  const path = logFor(ctx.store, workflow, stateDir, id);
  if (path === undefined) {
    ctx.io.out(`#${id} has no run log yet`);
    return 0;
  }
  ctx.io.out(`#${id} ${item.title} · ${basename(path)}`);
  await followLog(path, {
    isLive: () =>
      headlessStep(ctx.store, workflow, id) !== undefined
      && isWorkerUp(stateDir, item.projectId),
    out: ctx.io.out,
    sleep: ctx.io.sleep,
  });
  return 0;
}
