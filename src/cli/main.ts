#!/usr/bin/env bun
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  cardOf,
  dashboardOf,
  demoSource,
  keyHelp,
  renderDashboard,
  runCenter,
  runPanel,
  storeSource,
  tick,
} from '../center/index.ts';
import { gitOutput } from '../git/index.ts';
import { itemState } from '../item/index.ts';
import { logError } from '../log/index.ts';
import { initProject } from '../project/index.ts';
import { openSession } from '../session/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import {
  applyConfig,
  configFile,
  ensureSession,
  liveWindow,
  openItem,
  selectedItem,
  selectItem,
  sessionName,
  setSummary,
  showOverview,
  stampWindows,
  tmuxOn,
} from '../tmux/index.ts';
import { changeWorkflow } from '../workflow/index.ts';

function fail(e: unknown): void {
  console.error(logError(stateDir(), e));
  process.exit(1);
}

process.on('uncaughtException', fail);

process.on('unhandledRejection', fail);

const [command, arg] = process.argv.slice(2);

const socket = process.env.IGOR_TMUX_SOCKET;

const t = tmuxOn(socket);

const w = changeWorkflow;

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
  const { step, title } = itemState(s, w, itemId);
  openItem(t, sessionName, {
    itemId,
    command: igor('session', String(itemId)),
    cwd: process.cwd(),
    name: `#${itemId} ${title.slice(0, 24)}`,
    sidebar: igor('sidebar'),
  });
  return `#${itemId} open at ${step}`;
}

function openFromSidebar(s: Store, itemId: number): string {
  if (liveWindow(t, sessionName, itemId)) {
    return openInWindow(s, itemId);
  }
  showOverview(t, sessionName);
  return `#${itemId} is in the overview`;
}

function help(): string {
  const lines = keyHelp.map((k) => `  ${k}`);
  const shown = [
    'printf',
    quoted('%s\\n'),
    ...lines.map(quoted),
  ].join(' ');
  t([
    'display-popup',
    '-E',
    '-T',
    ' igor keys ',
    '-w',
    '32',
    '-h',
    String(lines.length + 3),
    `${shown}; stty -echo -icanon; dd bs=1 count=1 >/dev/null 2>&1`,
  ]);
  return '';
}

async function sidebar(isOverview: boolean): Promise<void> {
  const s = store();
  await runCenter(
    storeSource(s, w, {
      help,
      open: (itemId) =>
        isOverview ? openInWindow(s, itemId) : openFromSidebar(s, itemId),
      projectId: here(s),
      selection: {
        get: () => selectedItem(t, sessionName),
        set: (itemId) => selectItem(t, sessionName, itemId),
      },
    }),
  );
  s.close();
}

function statusBar(s: Store, now: Date): void {
  const cards = s.items().map((i) => cardOf(s, w, i.id, now));
  stampWindows(
    t,
    sessionName,
    Object.fromEntries(
      cards.map((c) => [
        c.id,
        c.status === 'stuck' ? 'stuck' : c.step,
      ]),
    ),
  );
  const needs = cards.filter((c) =>
    [
      'stuck',
      'waiting',
    ].includes(c.status),
  ).length;
  const running = cards.filter((c) => c.status === 'working').length;
  setSummary(t, sessionName, `needs you ${needs} · running ${running}`);
}

function dashboard(): void {
  const s = store();
  runPanel((cols, rows) => {
    const now = new Date();
    statusBar(s, now);
    const d = dashboardOf(s, w, now, selectedItem(t, sessionName));
    return renderDashboard(d, cols, rows);
  });
}

async function session(itemId: number): Promise<void> {
  const s = store();
  const said = await openSession(
    {
      stateDir: stateDir(),
      store: s,
      workflow: w,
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
  ensureSession(t, sessionName, {
    cwd: process.cwd(),
    main: igor('dashboard'),
    sidebar: igor('sidebar', 'overview'),
  });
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

if (command === 'sidebar') {
  await sidebar(arg === 'overview');
  process.exit(0);
}

if (command === 'session' && arg) {
  await session(Number(arg));
  process.exit(0);
}

if (command === undefined) {
  process.exit(await attach());
}

if (command === 'dashboard') {
  dashboard();
} else {
  console.error('usage: igor [init | demo]');
  console.error('the other commands arrive with Task 10');
  process.exit(2);
}
