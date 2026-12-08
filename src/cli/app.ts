import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Source, Ticker } from '../center/index.ts';
import {
  cardOf,
  keyHelp,
  runCenter,
  selected,
  storeSource,
} from '../center/index.ts';
import { gitOutput } from '../git/index.ts';
import { itemState } from '../item/index.ts';
import { abandonItem, isWorkerUp, restoreItem } from '../runner/index.ts';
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
  setFolder,
  setSummary,
  showOverview,
  stampWindows,
  tmuxOn,
} from '../tmux/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { dirsOf } from './dirs.ts';
import { follow, itemFolder } from './folder.ts';

const socket = process.env.IGOR_TMUX_SOCKET;

const t = tmuxOn(socket);

const w = changeWorkflow;

export function stateDir(): string {
  return dirsOf(process.env, homedir()).state;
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

function sourceFor(s: Store, open: (itemId: number) => string): Source {
  const deps = {
    ghBin: process.env.IGOR_GH_BIN,
    stateDir: stateDir(),
    store: s,
  };
  return storeSource(s, w, {
    help,
    open,
    abandon: (itemId, reason, deleteBranch) =>
      abandonItem(deps, itemId, reason, deleteBranch),
    isWorkerUp: (projectId) => isWorkerUp(stateDir(), projectId),
    projectId: here(s),
    restore: (itemId) => restoreItem(deps, itemId),
    selection: {
      get: () => selectedItem(t, sessionName),
      set: (itemId) => selectItem(t, sessionName, itemId),
    },
  });
}

export async function sidebar(): Promise<void> {
  const s = store();
  await runCenter(sourceFor(s, (itemId) => openFromSidebar(s, itemId)));
  s.close();
}

function statusBar(s: Store, now: Date): void {
  const cards = s
    .items()
    .map((i) => cardOf(s, w, i.id, now, isWorkerUp(stateDir(), i.projectId)));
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
  function count(statuses: string[]): number {
    return cards.filter((c) => statuses.includes(c.status)).length;
  }
  const needs = count([
    'stuck',
    'waiting',
  ]);
  const working = count([
    'working',
    'checking',
  ]);
  setSummary(t, sessionName, `needs you ${needs} · working ${working}`);
}

export async function board(): Promise<void> {
  const s = store();
  const toFolder = follow((folder) => setFolder(t, sessionName, folder));
  const tick: Ticker = (view) => {
    if (view.frame % 10 === 0) {
      statusBar(s, new Date());
    }
    const id = selected(view)?.id;
    toFolder(id === undefined ? undefined : itemFolder(s, stateDir(), id));
    return {
      ...view,
      frame: view.frame + 1,
    };
  };
  await runCenter(
    sourceFor(s, (itemId) => openInWindow(s, itemId)),
    tick,
  );
  s.close();
}

export async function session(itemId: number): Promise<void> {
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

export async function attach(): Promise<number> {
  ensureSession(t, sessionName, {
    board: igor('board'),
    cwd: process.cwd(),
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
