import { mkdirSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { isForge } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import { operatorInbox } from '../inbox/index.ts';
import { createItem, itemState, move, retry, setAfter } from '../item/index.ts';
import type { Command as GateCommand } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import { pushBack } from '../pushback/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { afterCommand } from './after.ts';
import type { Command, Ctx, Env, Io } from './ctx.ts';
import { idOf, onItem, refuse, textOf, usage } from './ctx.ts';
import { hook } from './hook.ts';
import { showItem } from './show.ts';
import { stopCommands } from './stop.ts';
import { work } from './work.ts';

export type { Ctx, Env, Io };

const w = changeWorkflow;

const usageLine = [
  'usage: igor [init | idea | after | inbox | show | approve | push | retry |',
  'shelve | resume | abandon | restore | work]',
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

function init(c: Ctx): number {
  const gates: GateCommand[] = [];
  const paths: string[] = [];
  let forge: Forge | undefined;
  for (let i = 0; i < c.args.length; i += 1) {
    const arg = c.args[i] ?? '';
    const value = c.args[i + 1] ?? '';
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
        return usage(c, initUsage);
      }
      continue;
    }
    if (arg !== '--gate') {
      paths.push(arg);
      continue;
    }
    const gate = gateOf(value);
    if (gate === undefined) {
      return usage(c, initUsage);
    }
    gates.push(gate);
  }
  const project = initProject(c.store, paths[0] ?? c.env.cwd, gates, forge);
  c.io.out(`registered ${project.name} (${project.path})`);
  return 0;
}

async function idea(c: Ctx): Promise<number> {
  const isAfter = c.args[0] === '--after';
  const after = isAfter ? idOf(c.args[1]) : undefined;
  const text = await textOf(c, c.args.slice(isAfter ? 2 : 0));
  if (text === '' || (isAfter && after === undefined)) {
    return usage(c, 'idea [--after <id>] <text>');
  }
  const repo = gitOutput(c.env.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const project = c.store.projects().find((p) => p.path === repo);
  if (!project) {
    refuse('this repo is not registered; run igor init first');
  }
  const id = c.store.transaction(() => {
    const made = createItem(c.store, project.id, text);
    if (after !== undefined) {
      setAfter(c.store, w, made, after);
    }
    return made;
  });
  const note = after === undefined ? '' : ` (after #${after})`;
  c.io.out(`#${id} ${itemState(c.store, w, id).title}${note}`);
  return 0;
}

function inbox(c: Ctx): number {
  const at = c.args.indexOf('-p');
  const projects = at < 0 ? undefined : (c.args[at + 1] ?? '').split(',');
  const names = new Map(
    c.store.projects().map((p) => [
      p.id,
      p.name,
    ]),
  );
  const items = operatorInbox(c.store, w, {
    projects,
  });
  for (const i of items) {
    const stuck = i.stuck ? `  (stuck: ${i.stuck})` : '';
    c.io.out(
      `#${i.id}  ${names.get(i.projectId)}  ${i.step}  ${i.title}${stuck}`,
    );
  }
  if (items.length === 0) {
    c.io.out('nothing needs you');
  }
  return 0;
}

function approve(c: Ctx, id: number): string {
  const { step, with: actor } = itemState(c.store, w, id);
  if (actor?.type !== 'operator') {
    refuse(`item #${id} at ${step} is not waiting on you`);
  }
  return `#${id} approved; now at ${move(c.store, w, id, 'approve').step}`;
}

const commands: Record<string, Command> = {
  hook,
  idea,
  inbox,
  init,
  work,
  ...stopCommands,
  after: afterCommand,
  approve: onItem('approve <id>', 'none', approve),
  push: onItem('push <id> <note>', 'stdin', (c, id, note) => {
    pushBack(c.store, w, id, note);
    return `#${id} pushed back to ${itemState(c.store, w, id).step}`;
  }),
  retry: onItem('retry <id> <reason>', 'args', (c, id, reason) => {
    retry(c.store, w, id, reason);
    return `#${id} retried`;
  }),
  show: onItem('show <id>', 'none', (c, id) => showItem(c.store, w, id)),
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
  } catch (e) {
    if (e instanceof IgorError) {
      io.err(`igor: ${e.message.replace(/^\[\w+\] /, '')}`);
      return 1;
    }
    throw e;
  }
}
