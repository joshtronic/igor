import { resume, shelve } from '../item/index.ts';
import { abandonItem, restoreItem } from '../runner/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Command, Ctx } from './ctx.ts';
import { onItem } from './ctx.ts';

const w = changeWorkflow;

function deps(c: Ctx): Parameters<typeof abandonItem>[0] {
  return {
    ghBin: c.env.ghBin,
    stateDir: c.env.stateDir,
    store: c.store,
  };
}

async function abandonCommand(c: Ctx): Promise<number> {
  const flag = '--delete-branch';
  const words = c.args.filter((a) => a !== flag);
  return await onItem(
    'abandon <id> <reason> [--delete-branch]',
    'args',
    (_, id, reason) => abandonItem(deps(c), id, reason, c.args.includes(flag)),
  )({
    ...c,
    args: words,
  });
}

export const stopCommands: Record<string, Command> = {
  abandon: abandonCommand,
  restore: onItem('restore <id>', 'none', (c, id) => restoreItem(deps(c), id)),
  resume: onItem(
    'resume <id>',
    'none',
    (c, id) => `#${id} resumed at ${resume(c.store, w, id).step}`,
  ),
  shelve: onItem('shelve <id> <reason>', 'args', (c, id, reason) => {
    shelve(c.store, w, id, reason);
    return `#${id} shelved`;
  }),
};
