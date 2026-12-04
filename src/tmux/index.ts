import { join } from 'node:path';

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

type Window = {
  id: string;
  item: string;
  role: string;
};

export const sessionName = 'igor';

export const configFile = join(import.meta.dir, 'igor.conf');

function withoutTmux(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== 'TMUX'),
  );
}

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

function windowsOf(t: Tmux, session: string): Window[] {
  return t([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_id}\t#{@igor-role}\t#{@igor-item}',
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id = '', role = '', item = ''] = line.split('\t');
      return {
        id,
        item,
        role,
      };
    });
}

export function ensureSession(
  t: Tmux,
  session: string,
  command: string,
  cwd: string,
): void {
  if (
    t([
      'has-session',
      '-t',
      `=${session}`,
    ]).ok
  ) {
    return;
  }
  const window = t([
    'new-session',
    '-d',
    '-s',
    session,
    '-n',
    'overview',
    '-c',
    cwd,
    '-P',
    '-F',
    '#{window_id}',
    command,
  ]).out;
  t([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-role',
    'overview',
  ]);
}

export function applyConfig(t: Tmux, file: string): void {
  t([
    'source-file',
    file,
  ]);
}

export function liveWindow(
  t: Tmux,
  session: string,
  itemId: number,
): string | undefined {
  return windowsOf(t, session).find((w) => w.item === String(itemId))?.id;
}

export function showOverview(t: Tmux, session: string): void {
  const overview = windowsOf(t, session).find((w) => w.role === 'overview');
  if (overview) {
    t([
      'select-window',
      '-t',
      overview.id,
    ]);
  }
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
}

function addSidebar(
  t: Tmux,
  window: string,
  pane: string,
  command: string,
): void {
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

export function askFocus(t: Tmux, session: string, itemId: number): void {
  t([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-focus',
    String(itemId),
  ]);
}

export function takeFocus(t: Tmux, session: string): number | undefined {
  const asked = t([
    'show-options',
    '-v',
    '-t',
    `=${session}:`,
    '@igor-focus',
  ]).out;
  if (asked === '') {
    return undefined;
  }
  t([
    'set-option',
    '-u',
    '-t',
    `=${session}:`,
    '@igor-focus',
  ]);
  return Number(asked);
}
