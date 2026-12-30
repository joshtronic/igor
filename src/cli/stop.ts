import { resume, shelve } from '../item/index.ts';
import { abandonItem, restoreItem } from '../runner/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Command, Ctx } from './ctx.ts';
import { onItem } from './ctx.ts';

const workflow = changeWorkflow;

function deps(ctx: Ctx): Parameters<typeof abandonItem>[0] {
  return {
    ghBin: ctx.env.ghBin,
    stateDir: ctx.env.stateDir,
    store: ctx.store,
  };
}

export const stopCommands: Record<string, Command> = {
  abandon: onItem('abandon <id> <reason>', 'args', (c, id, reason) =>
    abandonItem(deps(c), id, reason),
  ),
  restore: onItem('restore <id>', 'none', (c, id) => restoreItem(deps(c), id)),
  resume: onItem(
    'resume <id>',
    'none',
    (c, id) => `#${id} resumed at ${resume(c.store, workflow, id).step}`,
  ),
  shelve: onItem('shelve <id> <reason>', 'args', (c, id, reason) => {
    shelve(c.store, workflow, id, reason);
    return `#${id} shelved`;
  }),
};
