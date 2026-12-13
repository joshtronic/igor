import { join } from 'node:path';
import { socketPath, stopServer } from './server.ts';
import {
  addSidebar,
  installMend,
  mendWindows,
  sessionPane,
} from './sidebar.ts';
import type { Watched } from './watch.ts';
import { openWatch } from './watch.ts';
import type { Worker } from './windows.ts';
import {
  ensureWorkers,
  liveWindow,
  selectedItem,
  selectItem,
  setFolder,
  setSummary,
  showOverview,
} from './windows.ts';

export type { Watched, Worker };

export {
  ensureWorkers,
  installMend,
  liveWindow,
  mendWindows,
  openWatch,
  selectedItem,
  selectItem,
  setFolder,
  setSummary,
  showOverview,
  socketPath,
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
      out: ran.stdout.toString().replace(/\n$/, ''),
    };
  };
}

export function ensureSession(
  tmux: Tmux,
  session: string,
  overview: Overview,
): void {
  if (
    tmux([
      'has-session',
      '-t',
      `=${session}`,
    ]).ok
  ) {
    return;
  }
  const [window = ''] = tmux([
    'new-session',
    '-d',
    '-s',
    session,
    '-n',
    'overview',
    '-c',
    overview.cwd,
    '-P',
    '-F',
    '#{window_id}',
    overview.board,
  ]).out.split(' ');
  tmux([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-window',
    'overview',
  ]);
}

export function applyConfig(tmux: Tmux, file: string): void {
  tmux([
    'source-file',
    file,
  ]);
}

function newWindow(tmux: Tmux, session: string, shown: Shown): void {
  const [window = '', pane = ''] = tmux([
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
  tmux([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-item',
    String(shown.itemId),
  ]);
  addSidebar(tmux, window, pane, shown.sidebar);
  tmux([
    'select-window',
    '-t',
    window,
  ]);
}

export function openItem(tmux: Tmux, session: string, shown: Shown): void {
  const live = liveWindow(tmux, session, shown.itemId);
  if (live) {
    tmux([
      'select-window',
      '-t',
      live,
    ]);
    tmux([
      'select-pane',
      '-t',
      sessionPane(tmux, live),
    ]);
    return;
  }
  newWindow(tmux, session, shown);
}
