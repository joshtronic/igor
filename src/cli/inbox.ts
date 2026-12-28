import { operatorInbox } from '../inbox/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './ctx.ts';

export function inbox(ctx: Ctx): number {
  const at = ctx.args.indexOf('-p');
  const projects = at < 0 ? undefined : (ctx.args[at + 1] ?? '').split(',');
  const names = new Map(
    ctx.store.projects().map((p) => [
      p.id,
      p.name,
    ]),
  );
  const items = operatorInbox(ctx.store, changeWorkflow, {
    projects,
  });
  for (const item of items) {
    const stuck = item.stuck ? `  (stuck: ${item.stuck})` : '';
    const where = `${names.get(item.projectId)}  ${item.step}`;
    ctx.io.out(`#${item.id}  ${where}  ${item.title}${stuck}`);
  }
  if (items.length === 0) {
    ctx.io.out('nothing needs you');
  }
  return 0;
}
