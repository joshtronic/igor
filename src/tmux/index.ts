import { join } from 'node:path';
import { socketPath, stopServer } from './server.ts';
import type { Worker } from './windows.ts';
import {
  ensureWorkers,
  liveWindow,
  selectedItem,
  selectItem,
  setFolder,
  setSummary,
  showOverview,
  stampWindows,
} from './windows.ts';

export type { Worker };

export {
  ensureWorkers,
  liveWindow,
  selectedItem,
  selectItem,
  setFolder,
  setSummary,
  showOverview,
  socketPath,
  stampWindows,
  stopServer,
};

export type Ran = {
  ok: boolean;
  out: string;
};

export type Tmux = (args: string[]) => Ran;

export type Shown = {
  command: string;
  cwd: string;
  itemId: number;
  name: string;
  sidebar: string;
};

export const sessionName = 'igor';

export const configFile = join(import.meta.dir, 'igor.conf');

function withoutTmux(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== 'TMUX'),
  );
}

export type Overview = {
  board: string;
  cwd: string;
};

export function tmuxOn(socket?: string): Tmux {
  const server = socket
    ? [
        '-L',
        socket,
        '-f',
        '/dev/null',
      ]
    : [];
  return (args) => {
    const ran = Bun.spawnSync(
      [
        'tmux',
        ...server,
        ...args,
      ],
      {
        env: socket ? withoutTmux() : process.env,
        stderr: 'pipe',
        stdout: 'pipe',
      },
    );
    return {
      ok: ran.exitCode === 0,
      out: ran.stdout.toString().trim(),
    };
  };
}

export function ensureSession(t: Tmux, session: string, o: Overview): void {
  if (
    t([
      'has-session',
      '-t',
      `=${session}`,
    ]).ok
  ) {
    return;
  }
  const [window = ''] = t([
    'new-session',
    '-d',
    '-s',
    session,
    '-n',
    'overview',
    '-c',
    o.cwd,
    '-P',
    '-F',
    '#{window_id}',
    o.board,
  ]).out.split(' ');
  t([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-window',
    'overview',
  ]);
}

export function applyConfig(t: Tmux, file: string): void {
  t([
    'source-file',
    file,
  ]);
}

function sidebarWidth(t: Tmux, window: string): string {
  const total = Number(
    t([
      'display-message',
      '-p',
      '-t',
      window,
      '#{window_width}',
    ]).out,
  );
  return String(Math.min(50, Math.max(30, Math.floor(total / 4))));
}

function newWindow(t: Tmux, session: string, shown: Shown): void {
  const [window = '', pane = ''] = t([
    'new-window',
    '-d',
    '-t',
    `=${session}:`,
    '-n',
    shown.name,
    '-c',
    shown.cwd,
    '-P',
    '-F',
    '#{window_id} #{pane_id}',
    shown.command,
  ]).out.split(' ');
  t([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-item',
    String(shown.itemId),
  ]);
  addSidebar(t, window, pane, shown.sidebar);
  t([
    'select-window',
    '-t',
    window,
  ]);
}

function addSidebar(
  t: Tmux,
  window: string,
  pane: string,
  command: string,
): string {
  const sidebar = t([
    'split-window',
    '-h',
    '-b',
    '-d',
    '-l',
    sidebarWidth(t, window),
    '-t',
    pane,
    '-P',
    '-F',
    '#{pane_id}',
    command,
  ]).out;
  t([
    'set-option',
    '-p',
    '-t',
    sidebar,
    '@igor-role',
    'sidebar',
  ]);
  return sidebar;
}

function sessionPane(t: Tmux, window: string): string {
  const panes = t([
    'list-panes',
    '-t',
    window,
    '-F',
    '#{pane_id}\t#{@igor-role}',
  ]).out.split('\n');
  const found = panes.find((p) => !p.endsWith('\tsidebar')) ?? '';
  return found.split('\t')[0] ?? '';
}

export function openItem(t: Tmux, session: string, shown: Shown): void {
  const live = liveWindow(t, session, shown.itemId);
  if (live) {
    t([
      'select-window',
      '-t',
      live,
    ]);
    t([
      'select-pane',
      '-t',
      sessionPane(t, live),
    ]);
    return;
  }
  newWindow(t, session, shown);
}
