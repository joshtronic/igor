import { mkdirSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { isForge } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import { operatorInbox } from '../inbox/index.ts';
import {
  createItem,
  itemState,
  move,
  retry,
  setAfter,
  start,
} from '../item/index.ts';
import type { Command as GateCommand } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import { pushBack } from '../pushback/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { afterCommand } from './after.ts';
import type { Command, Ctx, Env, Io } from './ctx.ts';
import { idOf, onItem, refuse, textOf, usage } from './ctx.ts';
import { hook } from './hook.ts';
import { permissions } from './permissions.ts';
import { showItem } from './show.ts';
import { stopCommands } from './stop.ts';
import { watch } from './watch.ts';
import { work } from './work.ts';
import { workerCommand } from './worker.ts';

export type { Ctx, Env, Io };

const workflow = changeWorkflow;

const usageLine = [
  'usage: igor [init | idea | after | inbox | show | approve | push | retry |',
  'shelve | resume | abandon | restore | go | watch | work | worker |',
  'permissions]',
].join(' ');

const initUsage = 'init [path] [--forge <name>] --gate <name>=<command>';

function gateOf(arg: string): GateCommand | undefined {
  const [name = '', ...cmd] = arg.split('=');
  const words = cmd.join('=').split(' ').filter(Boolean);
  return name === '' || words.length === 0
    ? undefined
    : {
        name,
        cmd: words,
      };
}

function init(ctx: Ctx): number {
  const gates: GateCommand[] = [];
  const paths: string[] = [];
  let forge: Forge | undefined;
  for (let i = 0; i < ctx.args.length; i += 1) {
    const arg = ctx.args[i] ?? '';
    const value = ctx.args[i + 1] ?? '';
    if (
      [
        '--forge',
        '--gate',
      ].includes(arg)
    ) {
      i += 1;
    }
    if (arg === '--forge') {
      forge = isForge(value) ? value : undefined;
      if (forge === undefined) {
        return usage(ctx, initUsage);
      }
      continue;
    }
    if (arg !== '--gate') {
      paths.push(arg);
      continue;
    }
    const gate = gateOf(value);
    if (gate === undefined) {
      return usage(ctx, initUsage);
    }
    gates.push(gate);
  }
  const project = initProject(ctx.store, paths[0] ?? ctx.env.cwd, gates, forge);
  ctx.io.out(`registered ${project.name} (${project.path})`);
  return 0;
}

async function idea(ctx: Ctx): Promise<number> {
  const isAfter = ctx.args[0] === '--after';
  const after = isAfter ? idOf(ctx.args[1]) : undefined;
  const text = await textOf(ctx, ctx.args.slice(isAfter ? 2 : 0));
  if (text === '' || (isAfter && after === undefined)) {
    return usage(ctx, 'idea [--after <id>] <text>');
  }
  const repo = gitOutput(ctx.env.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const project = ctx.store.projects().find((p) => p.path === repo);
  if (!project) {
    refuse('this repo is not registered; run igor init first');
  }
  const id = ctx.store.transaction(() => {
    const made = createItem(ctx.store, project.id, text);
    if (after !== undefined) {
      setAfter(ctx.store, workflow, made, after);
    }
    return made;
  });
  const note = after === undefined ? '' : ` (after #${after})`;
  ctx.io.out(`#${id} ${itemState(ctx.store, workflow, id).title}${note}`);
  return 0;
}

function inbox(ctx: Ctx): number {
  const at = ctx.args.indexOf('-p');
  const projects = at < 0 ? undefined : (ctx.args[at + 1] ?? '').split(',');
  const names = new Map(
    ctx.store.projects().map((p) => [
      p.id,
      p.name,
    ]),
  );
  const items = operatorInbox(ctx.store, workflow, {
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

function approve(ctx: Ctx, id: number): string {
  const { step, with: actor } = itemState(ctx.store, workflow, id);
  if (actor?.type !== 'operator') {
    refuse(`item #${id} at ${step} is not waiting on you`);
  }
  const moved = move(ctx.store, workflow, id, 'approve');
  return `#${id} approved; now at ${moved.step}`;
}

const commands: Record<string, Command> = {
  hook,
  idea,
  inbox,
  init,
  permissions,
  watch,
  work,
  ...stopCommands,
  after: afterCommand,
  approve: onItem('approve <id>', 'none', approve),
  go: onItem('go <id>', 'none', (c, id) => {
    const { step } = start(c.store, workflow, id);
    return `#${id} started; now at ${step}`;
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

export const commandNames = Object.keys(commands);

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
