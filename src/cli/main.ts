#!/usr/bin/env bun
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { demoSource, runCenter, storeSource, tick } from '../center/index.ts';
import { gitOutput } from '../git/index.ts';
import { itemState } from '../item/index.ts';
import { initProject } from '../project/index.ts';
import { openSession } from '../session/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import {
  applyConfig,
  askFocus,
  configFile,
  ensureSession,
  liveWindow,
  openItem,
  sessionName,
  showOverview,
  takeFocus,
  tmuxOn,
} from '../tmux/index.ts';
import { changeWorkflow } from '../workflow/index.ts';

const [command, arg] = process.argv.slice(2);

const socket = process.env.IGOR_TMUX_SOCKET;

const t = tmuxOn(socket);

function stateDir(): string {
  return (
    process.env.IGOR_STATE_DIR ?? join(homedir(), '.local/state/igor-harness')
  );
}

function store(): Store {
  mkdirSync(stateDir(), {
    recursive: true,
  });
  return openStore(stateDir());
}

function here(s: Store): number | undefined {
  const repo = gitOutput(process.cwd(), [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  return s.projects().find((p) => p.path === repo)?.id;
}

function quoted(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

function igor(...args: string[]): string {
  const env = [
    `IGOR_STATE_DIR=${quoted(stateDir())}`,
    ...(socket
      ? [
          `IGOR_TMUX_SOCKET=${quoted(socket)}`,
        ]
      : []),
  ];
  return [
    'env',
    ...env,
    quoted(process.execPath),
    quoted(Bun.main),
    ...args.map(quoted),
  ].join(' ');
}

function openInWindow(s: Store, itemId: number): string {
  const { step } = itemState(s, changeWorkflow, itemId);
  openItem(t, sessionName, {
    itemId,
    command: igor('session', String(itemId)),
    cwd: process.cwd(),
    name: `#${itemId} ${step}`,
    sidebar: igor('sidebar'),
  });
  return `#${itemId} open in its own window`;
}

function openFromSidebar(s: Store, itemId: number): string {
  if (liveWindow(t, sessionName, itemId)) {
    return openInWindow(s, itemId);
  }
  askFocus(t, sessionName, itemId);
  showOverview(t, sessionName);
  return `#${itemId} is in the overview`;
}

async function center(isOverview: boolean): Promise<void> {
  const s = store();
  await runCenter(
    storeSource(s, changeWorkflow, {
      focus: isOverview
        ? (): number | undefined => takeFocus(t, sessionName)
        : undefined,
      open: (itemId) =>
        isOverview ? openInWindow(s, itemId) : openFromSidebar(s, itemId),
      projectId: here(s),
    }),
  );
  s.close();
}

async function session(itemId: number): Promise<void> {
  const s = store();
  const said = await openSession(
    {
      stateDir: stateDir(),
      store: s,
      workflow: changeWorkflow,
    },
    itemId,
  );
  s.close();
  const inPane = tmuxOn();
  inPane([
    'display-message',
    '-d',
    '5000',
    said,
  ]);
  inPane([
    'kill-window',
    '-t',
    process.env.TMUX_PANE ?? '',
  ]);
}

async function attach(): Promise<number> {
  ensureSession(t, sessionName, igor('overview'), process.cwd());
  applyConfig(t, configFile);
  const isInside = process.env.TMUX !== undefined && socket === undefined;
  const server = socket
    ? [
        '-L',
        socket,
      ]
    : [];
  const ran = Bun.spawn(
    [
      'tmux',
      ...server,
      isInside ? 'switch-client' : 'attach-session',
      '-t',
      `=${sessionName}`,
    ],
    {
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  return await ran.exited;
}

if (command === 'demo') {
  await runCenter(demoSource(), tick);
  process.exit(0);
}

if (command === 'init') {
  const s = store();
  const project = initProject(s, process.cwd(), []);
  console.log(`igor: ${project.name} registered (${project.path})`);
  console.log('igor: its gates go in .igor/config.json');
  s.close();
  process.exit(0);
}

if (
  command !== undefined
  && [
    'overview',
    'sidebar',
  ].includes(command)
) {
  await center(command === 'overview');
  process.exit(0);
}

if (command === 'session' && arg) {
  await session(Number(arg));
  process.exit(0);
}

if (command === undefined) {
  process.exit(await attach());
}

console.error('usage: igor [init | demo]');

console.error('the other commands arrive with Task 10');

process.exit(2);
