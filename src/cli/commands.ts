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
import type { Rules } from '../machine/index.ts';
import { isRules } from '../machine/index.ts';
import type { Gates } from '../project/index.ts';
import {
  initProject,
  isGateRole,
  verifiedLines,
  verifyGates,
} from '../project/index.ts';
import { pushBack } from '../pushback/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { afterCommand } from './after.ts';
import { bench } from './bench.ts';
import type { Command, Ctx, Env, Io } from './ctx.ts';
import { idOf, onItem, refuse, textOf, usage } from './ctx.ts';
import { doctor } from './doctor.ts';
import { githubApp } from './github-app.ts';
import { hook } from './hook.ts';
import { model } from './model.ts';
import { engine, permissions, rules } from './settings.ts';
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
  'bench | doctor | engine | github-app | model | permissions | rules]',
].join(' ');

const initUsage =
  'init [path] [--forge <name>] [--rules repo|local] [--into <project>] '
  + '--gate <role>=<command>';

function didAddGate(gates: Gates, arg: string): boolean {
  const at = arg.indexOf('=');
  const role = arg.slice(0, at);
  const command = arg.slice(at + 1).trim();
  if (at < 0 || command === '' || !isGateRole(role) || gates[role]) {
    return false;
  }
  gates[role] = command;
  return true;
}

type InitArgs = {
  gates: Gates;
  paths: string[];
  forge?: Forge;
  into?: string;
  rules?: Rules;
};

function didTakeFlag(found: InitArgs, flag: string, value: string): boolean {
  if (flag === '--forge' && isForge(value)) {
    found.forge = value;
    return true;
  }
  if (flag === '--rules' && isRules(value)) {
    found.rules = value;
    return true;
  }
  if (flag === '--into' && value !== '') {
    found.into = value;
    return true;
  }
  return flag === '--gate' && didAddGate(found.gates, value);
}

function initArgs(args: string[]): InitArgs | undefined {
  const found: InitArgs = {
    gates: {},
    paths: [],
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('--')) {
      found.paths.push(arg);
      continue;
    }
    i += 1;
    if (!didTakeFlag(found, arg, args[i] ?? '')) {
      return undefined;
    }
  }
  return found;
}

function init(ctx: Ctx): number {
  const found = initArgs(ctx.args);
  if (!found) {
    return usage(ctx, initUsage);
  }
  const { forge, gates, into, paths, rules } = found;
  const target =
    into === undefined
      ? undefined
      : (ctx.store.projects().find((p) => p.name === into)
        ?? refuse(`no project named ${into}; nothing was registered`));
  const path = paths[0] ?? ctx.env.cwd;
  const repo = gitOutput(path, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const verified = repo ? verifyGates(repo, gates, ctx.env.stateDir) : [];
  if (verified.length > 0) {
    ctx.io.out(verifiedLines(verified).join('\n'));
  }
  if (verified.some((one) => !one.ok)) {
    refuse('fix the gates above; nothing was registered');
  }
  const project = initProject(ctx.store, path, gates, forge, {
    configDir: ctx.env.configDir,
    ...(rules
      ? {
          rules,
        }
      : {}),
  });
  const lead = target?.leadId ?? target?.id;
  if (target && lead !== undefined && lead !== project.id) {
    ctx.store.joinGroup(project.id, lead);
  }
  const grouped = target ? `, grouped with ${target.name}` : '';
  ctx.io.out(`registered ${project.name} (${project.path})${grouped}`);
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
  bench,
  doctor,
  engine,
  hook,
  idea,
  inbox,
  init,
  model,
  permissions,
  rules,
  watch,
  work,
  ...stopCommands,
  after: afterCommand,
  approve: onItem('approve <id>', 'none', approve),
  'github-app': githubApp,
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
