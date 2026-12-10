import type { Tmux } from './index.ts';

function sidebarWidth(tmux: Tmux, window: string): string {
  const total = Number(
    tmux([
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
  tmux: Tmux,
  window: string,
  pane: string,
  command: string,
): string {
  const sidebar = tmux([
    'split-window',
    '-h',
    '-b',
    '-d',
    '-l',
    sidebarWidth(tmux, window),
    '-t',
    pane,
    '-P',
    '-F',
    '#{pane_id}',
    command,
  ]).out;
  tmux([
    'set-option',
    '-p',
    '-t',
    sidebar,
    '@igor-role',
    'sidebar',
  ]);
  return sidebar;
}

export function sessionPane(tmux: Tmux, window: string): string {
  const panes = tmux([
    'list-panes',
    '-t',
    window,
    '-F',
    '#{pane_id}\t#{@igor-role}',
  ]).out.split('\n');
  const found = panes.find((p) => !p.endsWith('\tsidebar')) ?? '';
  return found.split('\t')[0] ?? '';
}

function itemWindows(tmux: Tmux, session: string): string[] {
  return tmux([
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

function roles(tmux: Tmux, window: string): string[] {
  return tmux([
    'list-panes',
    '-t',
    window,
    '-F',
    '#{@igor-role}',
  ]).out.split('\n');
}

export function mendWindows(
  tmux: Tmux,
  session: string,
  sidebar: string,
): void {
  for (const window of itemWindows(tmux, session)) {
    const panes = roles(tmux, window);
    if (!panes.includes('')) {
      tmux([
        'kill-window',
        '-t',
        window,
      ]);
    } else if (!panes.includes('sidebar')) {
      addSidebar(tmux, window, sessionPane(tmux, window), sidebar);
    }
  }
}

export function installMend(
  tmux: Tmux,
  session: string,
  command: string,
): void {
  tmux([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-mend',
    command,
  ]);
  tmux([
    'set-hook',
    '-t',
    `=${session}:`,
    'after-kill-pane',
    'run-shell -b "#{@igor-mend}"',
  ]);
}
