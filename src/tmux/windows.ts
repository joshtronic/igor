import type { Tmux } from './index.ts';

type Window = {
  id: string;
  item: string;
  role: string;
};

function windowsOf(t: Tmux, session: string): Window[] {
  return t([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_id}\t#{@igor-window}\t#{@igor-item}',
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

export function selectItem(t: Tmux, session: string, itemId: number): void {
  t([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-selected',
    String(itemId),
  ]);
}

export function selectedItem(t: Tmux, session: string): number | undefined {
  const selected = t([
    'show-options',
    '-v',
    '-t',
    `=${session}:`,
    '@igor-selected',
  ]).out;
  return selected === '' ? undefined : Number(selected);
}

export function stampWindows(
  t: Tmux,
  session: string,
  steps: Record<number, string>,
): void {
  for (const w of windowsOf(t, session)) {
    const step = steps[Number(w.item)];
    if (w.item !== '' && step !== undefined) {
      t([
        'set-option',
        '-w',
        '-t',
        w.id,
        '@igor-step',
        step,
      ]);
    }
  }
}

export function setSummary(t: Tmux, session: string, text: string): void {
  t([
    'set-option',
    '-t',
    `=${session}:`,
    '@igor-summary',
    text,
  ]);
}

export function setFolder(t: Tmux, session: string, folder: string): void {
  t([
    '-C',
    'attach-session',
    '-t',
    `=${session}`,
    '-c',
    folder,
  ]);
}
