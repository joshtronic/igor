import type { Tmux } from './index.ts';

type Window = {
  id: string;
  item: string;
  project: string;
  role: string;
};

function windowsOf(tmux: Tmux, session: string): Window[] {
  return tmux([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_id}\t#{@igor-window}\t#{@igor-item}\t#{@igor-project}',
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id = '', role = '', item = '', project = ''] = line.split('\t');
      return {
        id,
        item,
        project,
        role,
      };
    });
}

export function liveWindow(
  tmux: Tmux,
  session: string,
  itemId: number,
): string | undefined {
  return windowsOf(tmux, session).find((w) => w.item === String(itemId))?.id;
}

export function showOverview(tmux: Tmux, session: string): void {
  const overview = windowsOf(tmux, session).find((w) => w.role === 'overview');
  if (overview) {
    tmux([
      'select-window',
      '-t',
      overview.id,
    ]);
  }
}

export function selectItem(tmux: Tmux, session: string, itemId: number): void {
  tmux([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-selected',
    String(itemId),
  ]);
}

export function selectedItem(tmux: Tmux, session: string): number | undefined {
  const selected = tmux([
    'show-options',
    '-v',
    '-t',
    `=${session}:`,
    '@igor-selected',
  ]).out;
  return selected === '' ? undefined : Number(selected);
}

export function setSummary(tmux: Tmux, session: string, text: string): void {
  tmux([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-summary',
    text,
  ]);
}

export function setFolder(tmux: Tmux, session: string, folder: string): void {
  tmux([
    '-C',
    'attach-session',
    '-t',
    `=${session}`,
    '-c',
    folder,
  ]);
}
