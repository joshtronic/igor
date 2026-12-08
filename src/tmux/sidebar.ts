import type { Tmux } from './index.ts';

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

export function addSidebar(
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

export function sessionPane(t: Tmux, window: string): string {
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

function itemWindows(t: Tmux, session: string): string[] {
  return t([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_id}\t#{@igor-item}',
  ])
    .out.split('\n')
    .filter((line) => !line.endsWith('\t'))
    .map((line) => line.split('\t')[0] ?? '');
}

function roles(t: Tmux, window: string): string[] {
  return t([
    'list-panes',
    '-t',
    window,
    '-F',
    '#{@igor-role}',
  ]).out.split('\n');
}

export function mendWindows(t: Tmux, session: string, sidebar: string): void {
  for (const window of itemWindows(t, session)) {
    const panes = roles(t, window);
    if (!panes.includes('')) {
      t([
        'kill-window',
        '-t',
        window,
      ]);
    } else if (!panes.includes('sidebar')) {
      addSidebar(t, window, sessionPane(t, window), sidebar);
    }
  }
}

export function installMend(t: Tmux, session: string, command: string): void {
  t([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-mend',
    command,
  ]);
  t([
    'set-hook',
    '-t',
    `=${session}:`,
    'after-kill-pane',
    'run-shell -b "#{@igor-mend}"',
  ]);
}
