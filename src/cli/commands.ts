import { mkdirSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import { gitOutput } from '../git/index.ts';
import { createItem, itemState, move, retry, start } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { advise } from './advise.ts';
import { afterCommand } from './after.ts';
import { bench } from './bench.ts';
import type { Command, Ctx, Env, Io } from './ctx.ts';
import { onItem, refuse, textOf, usage } from './ctx.ts';
import { doctor } from './doctor.ts';
import { hook } from './hook.ts';
import { inbox } from './inbox.ts';
import { init } from './init.ts';
import { model } from './model.ts';
import { setup } from './setup.ts';
import { showItem } from './show.ts';
import { stats } from './stats.ts';
import { stopCommands } from './stop.ts';
import { upgradeCommand } from './upgrade-command.ts';
import { versionCommands } from './version.ts';
import { watch } from './watch.ts';
import { work } from './work.ts';
import { workerCommand } from './worker.ts';

export type { Ctx, Env, Io };

const workflow = changeWorkflow;

const usageLine = [
  'usage: igor [init | idea | after | inbox | show | approve | merge | push |',
  'retry |',
  'shelve | resume | abandon | restore | go | watch | work | worker | bench |',
  'advise | doctor | model | setup | stats | upgrade | version]',
].join(' ');

async function idea(ctx: Ctx): Promise<number> {
  const text = await textOf(ctx, ctx.args);
  if (text === '' || ctx.args[0]?.startsWith('-')) {
    return usage(ctx, 'idea <text>');
  }
  const repo = gitOutput(ctx.env.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const project = ctx.store.projects().find((p) => p.path === repo);
  if (!project) {
    refuse('this repo is not registered; run igor init first');
  }
  const id = createItem(ctx.store, project.id, text);
  ctx.io.out(`#${id} ${itemState(ctx.store, workflow, id).title}`);
  return 0;
}

function approve(ctx: Ctx, id: number): string {
  const { step, with: actor } = itemState(ctx.store, workflow, id);
  if (
    [
      'review',
      'land',
    ].includes(step)
  ) {
    refuse(`item #${id} is waiting for merge; run igor merge ${id}`);
  }
  if (actor?.type !== 'operator' || step !== 'approve') {
    refuse(`item #${id} at ${step} is not waiting on you`);
  }
  const moved = move(ctx.store, workflow, id, 'approve');
  return `#${id} approved; now at ${moved.step}`;
}

const commands: Record<string, Command> = {
  advise,
  bench,
  doctor,
  hook,
  idea,
  inbox,
  init,
  model,
  setup,
  stats,
  watch,
  work,
  upgrade: (ctx) => upgradeCommand(ctx),
  ...stopCommands,
  ...versionCommands,
  after: afterCommand,
  approve: onItem('approve <id>', 'none', approve),
  go: onItem('go <id>', 'none', (c, id) => {
    const { step } = start(c.store, workflow, id);
    return `#${id} started; now at ${step}`;
  }),
  merge: onItem('merge <id>', 'none', (c, id) => {
    const { step, with: actor } = itemState(c.store, workflow, id);
    if (
      actor?.type !== 'operator'
      || ![
        'review',
        'land',
      ].includes(step)
    ) {
      refuse(`item #${id} at ${step} is not waiting to merge`);
    }
    const moved = move(c.store, workflow, id, 'approve');
    return `#${id} approved for merge; now at ${moved.step}`;
  }),
  push: onItem('push <id> <note>', 'stdin', (c, id, note) => {
    pushBack(c.store, workflow, id, note);
    return `#${id} pushed back to ${itemState(c.store, workflow, id).step}`;
  }),
  retry: onItem('retry <id> <reason>', 'args', (c, id, reason) => {
    retry(c.store, workflow, id, reason);
    return `#${id} retried`;
  }),
  show: onItem('show <id>', 'none', (c, id) => showItem(c.store, workflow, id)),
  worker: workerCommand,
};

export const commandNames = Object.keys(commands).filter(
  (name) => !name.startsWith('-'),
);

export async function runCommand(
  argv: string[],
  env: Env,
  io: Io,
): Promise<number> {
  const [name = '', ...args] = argv;
  const command = commands[name];
  if (!command) {
    io.err(usageLine);
    return 2;
  }
  mkdirSync(env.stateDir, {
    recursive: true,
  });
  using closing = new DisposableStack();
  const store = openStore(env.stateDir);
  closing.defer(() => store.close());
  try {
    return await command({
      args,
      env,
      io,
      store,
    });
  } catch (error) {
    if (error instanceof IgorError) {
      io.err(`igor: ${error.message.replace(/^\[\w+\] /, '')}`);
      return 1;
    }
    throw error;
  }
}
