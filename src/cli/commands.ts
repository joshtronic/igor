import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { claudeEngine } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { isForge } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import { operatorInbox, waitingLine } from '../inbox/index.ts';
import { createItem, itemState, move, retry } from '../item/index.ts';
import type { Command as GateCommand } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Worked } from '../runner/index.ts';
import { withLock, workOnce } from '../runner/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { showItem } from './show.ts';

export type Env = {
  configDir: string;
  cwd: string;
  stateDir: string;
  claudeBin?: string;
  ghBin?: string;
};

export type Io = {
  err: (line: string) => void;
  out: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
  stdin: () => Promise<string>;
};

type Ctx = {
  args: string[];
  env: Env;
  io: Io;
  store: Store;
};

type Command = (c: Ctx) => Promise<number> | number;

const w = changeWorkflow;

const usageLine =
  'usage: igor [init | idea | inbox | show | approve | push | retry | work]';

function usage(c: Ctx, line: string): number {
  c.io.err(`usage: igor ${line}`);
  return 2;
}

function refuse(message: string): never {
  throw new IgorError('cli', message);
}

function idOf(arg: string | undefined): number | undefined {
  return arg && /^\d+$/.test(arg) ? Number(arg) : undefined;
}

async function textOf(c: Ctx, from: string[]): Promise<string> {
  const given = from.join(' ').trim();
  return given === '' ? (await c.io.stdin()).trim() : given;
}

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
  const text = await textOf(c, c.args);
  if (text === '') {
    return usage(c, 'idea <text>');
  }
  const repo = gitOutput(c.env.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const project = c.store.projects().find((p) => p.path === repo);
  if (!project) {
    refuse('this repo is not registered; run igor init first');
  }
  const id = createItem(c.store, project.id, text);
  c.io.out(`#${id} ${itemState(c.store, w, id).title}`);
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

type TextFrom = 'args' | 'none' | 'stdin';

function onItem(
  line: string,
  from: TextFrom,
  act: (c: Ctx, id: number, text: string) => string,
): Command {
  return async (c) => {
    const id = idOf(c.args[0]);
    const rest = c.args.slice(1);
    const text =
      from === 'stdin' ? await textOf(c, rest) : rest.join(' ').trim();
    if (id === undefined || (from !== 'none' && text === '')) {
      return usage(c, line);
    }
    c.io.out(act(c, id, text));
    return 0;
  };
}

function approve(c: Ctx, id: number): string {
  const { step, with: actor } = itemState(c.store, w, id);
  if (actor?.type !== 'operator') {
    refuse(`item #${id} at ${step} is not waiting on you`);
  }
  return `#${id} approved; now at ${move(c.store, w, id, 'approve').step}`;
}

function workedLine(done: Worked): string {
  const why = done.reason === undefined ? '' : `: ${done.reason}`;
  return `#${done.itemId} ${done.step}: ${done.outcome}${why}`;
}

async function work(c: Ctx): Promise<number> {
  const tokenFile = join(c.env.configDir, 'claude-token');
  if (!existsSync(tokenFile)) {
    refuse(
      [
        `no token at ${tokenFile};`,
        'save one from claude setup-token there, mode 600',
      ].join(' '),
    );
  }
  const deps = {
    briefs: briefs(),
    engine: claudeEngine({
      tokenFile,
      claudeBin: c.env.claudeBin,
    }),
    ghBin: c.env.ghBin,
    stateDir: c.env.stateDir,
    store: c.store,
  };
  const once = c.args.includes('--once');
  return await withLock(c.env.stateDir, async () => {
    let said = '';
    do {
      const done = await workOnce(deps);
      const line = done ? workedLine(done) : waitingLine(c.store, w);
      if (line !== said) {
        c.io.out(line);
      }
      said = done ? '' : line;
      if (!(done || once)) {
        await c.io.sleep(10000);
      }
    } while (!once);
    return 0;
  });
}

const commands: Record<string, Command> = {
  idea,
  inbox,
  init,
  work,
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
