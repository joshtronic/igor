import type { Tmux } from './index.ts';

type Window = {
  id: string;
  item: string;
  project: string;
  role: string;
};

export type Worker = {
  command: string;
  cwd: string;
  name: string;
};

function windowsOf(t: Tmux, session: string): Window[] {
  return t([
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

function openWorker(t: Tmux, session: string, worker: Worker): void {
  const window = t([
    'new-window',
    '-d',
    '-t',
    `=${session}:`,
    '-n',
    `[${worker.name}] worker`,
    '-c',
    worker.cwd,
    '-P',
    '-F',
    '#{window_id}',
    worker.command,
  ]).out;
  for (const [option, value] of [
    [
      'remain-on-exit',
      'on',
    ],
    [
      '@igor-window',
      'worker',
    ],
    [
      '@igor-project',
      worker.name,
    ],
  ]) {
    t([
      'set-option',
      '-w',
      '-t',
      window,
      option ?? '',
      value ?? '',
    ]);
  }
}

export function ensureWorkers(
  t: Tmux,
  session: string,
  workers: Worker[],
): void {
  const open = windowsOf(t, session)
    .filter((w) => w.role === 'worker')
    .map((w) => w.project);
  for (const worker of workers) {
    if (!open.includes(worker.name)) {
      openWorker(t, session, worker);
    }
  }
}
