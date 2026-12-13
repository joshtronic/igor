import type { Tmux } from './index.ts';

export type Watched = {
  command: string;
  cwd: string;
  itemId: number;
  name: string;
};

export function openWatch(
  tmux: Tmux,
  session: string,
  watched: Watched,
): string | undefined {
  const watching = tmux([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{@igor-watch}',
  ]).out.split('\n');
  if (watching.includes(String(watched.itemId))) {
    return undefined;
  }
  const window = tmux([
    'new-window',
    '-d',
    '-t',
    `=${session}:`,
    '-n',
    watched.name,
    '-c',
    watched.cwd,
    '-P',
    '-F',
    '#{window_id}',
    watched.command,
  ]).out;
  tmux([
    'set-option',
    '-w',
    '-t',
    window,
    '@igor-watch',
    String(watched.itemId),
  ]);
  return window;
}
