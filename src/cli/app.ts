import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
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
import { dirsOf, readEngine, readPermissions } from '../machine/index.ts';
import { abandonItem, restoreItem } from '../runner/index.ts';
import { openSession, sessionLabel } from '../session/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import {
  applyConfig,
  configFile,
  ensureSession,
  installMend,
  liveWindow,
  mendWindows,
  openItem,
  selectedItem,
  selectItem,
  sessionName,
  setFolder,
  showOverview,
  tmuxOn,
} from '../tmux/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { startWorker, workerPid } from './background.ts';
import { detachWorker } from './detach.ts';
import { follow, itemFolder } from './folder.ts';
import { offerRegister } from './register.ts';
import { quoted, selfCommand } from './self.ts';
import type { Place } from './status.ts';
import { statusBar, watchWindow } from './status.ts';

const socket = process.env.IGOR_TMUX_SOCKET;

const tmux = tmuxOn(socket);

const workflow = changeWorkflow;

export function stateDir(): string {
  return dirsOf(process.env, homedir()).state;
}

function openStateStore(): Store {
  mkdirSync(stateDir(), {
    recursive: true,
  });
  return openStore(stateDir());
}

function here(store: Store): number | undefined {
  const repo = gitOutput(process.cwd(), [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  return store.projects().find((p) => p.path === repo)?.id;
}

function isWorkerUp(): boolean {
  return workerPid(stateDir()) !== undefined;
}

function igor(...args: string[]): string {
  return selfCommand(stateDir(), socket, ...args);
}

function openInWindow(store: Store, itemId: number): string {
  const item = itemState(store, workflow, itemId);
  openItem(tmux, sessionName, {
    itemId,
    command: igor('session', String(itemId)),
    cwd: process.cwd(),
    name: sessionLabel(store, item),
    sidebar: igor('sidebar'),
  });
  return `#${itemId} open at ${item.step}`;
}

function openFromSidebar(store: Store, itemId: number): string {
  if (liveWindow(tmux, sessionName, itemId)) {
    return openInWindow(store, itemId);
  }
  showOverview(tmux, sessionName);
  return `#${itemId} is in the overview`;
}

function help(): string {
  const lines = keyHelp.map((k) => `  ${k}`);
  const shown = [
    'printf',
    quoted('%s\\n'),
    ...lines.map(quoted),
  ].join(' ');
  tmux([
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

function sourceFor(store: Store, open: (itemId: number) => string): Source {
  const deps = {
    store,
    ghBin: process.env.IGOR_GH_BIN,
    stateDir: stateDir(),
  };
  return storeSource(store, workflow, {
    help,
    isWorkerUp,
    open,
    abandon: (itemId, reason, deleteBranch) =>
      abandonItem(deps, itemId, reason, deleteBranch),
    projectId: here(store),
    restore: (itemId) => restoreItem(deps, itemId),
    selection: {
      get: () => selectedItem(tmux, sessionName),
      set: (itemId) => selectItem(tmux, sessionName, itemId),
    },
    watch: (itemId) => watchWindow(place(), store, itemId),
  });
}

export async function sidebar(): Promise<void> {
  const store = openStateStore();
  await runCenter(sourceFor(store, (itemId) => openFromSidebar(store, itemId)));
  store.close();
}

function place(): Place {
  return {
    igor,
    tmux,
    session: sessionName,
    stateDir: stateDir(),
  };
}

export async function board(): Promise<void> {
  const store = openStateStore();
  const toFolder = follow((folder) => setFolder(tmux, sessionName, folder));
  const tick: Ticker = (view) => {
    if (view.frame % 10 === 0) {
      statusBar(
        place(),
        store
          .items()
          .map((i) => cardOf(store, workflow, i.id, new Date(), isWorkerUp())),
      );
    }
    const id = selected(view)?.id;
    toFolder(id === undefined ? undefined : itemFolder(store, stateDir(), id));
    return {
      ...view,
      frame: view.frame + 1,
    };
  };
  await runCenter(
    sourceFor(store, (itemId) => openInWindow(store, itemId)),
    tick,
  );
  store.close();
}

export async function session(itemId: number): Promise<void> {
  const store = openStateStore();
  const said = await openSession(
    {
      store,
      workflow,
      configDir: dirsOf(process.env, homedir()).config,
      engine: readEngine(dirsOf(process.env, homedir()).config),
      permissions: readPermissions(dirsOf(process.env, homedir()).config),
      piBin: process.env.IGOR_PI_BIN,
      stateDir: stateDir(),
    },
    itemId,
  );
  store.close();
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

export function mend(): void {
  mendWindows(tmux, sessionName, igor('sidebar'));
}

async function offerHere(store: Store): Promise<void> {
  if (!(process.stdin.isTTY && process.stdout.isTTY)) {
    return;
  }
  const lines = createInterface({
    input: process.stdin,
  });
  const next = lines[Symbol.asyncIterator]();
  await offerRegister({
    store,
    ask: async (question) => {
      process.stdout.write(question);
      const read = await next.next();
      return read.done ? undefined : String(read.value);
    },
    configDir: dirsOf(process.env, homedir()).config,
    cwd: process.cwd(),
    engine: readEngine(dirsOf(process.env, homedir()).config),
    out: (line) => console.log(line),
    piBin: process.env.IGOR_PI_BIN,
    stateDir: stateDir(),
  });
  lines.close();
}

export async function attach(): Promise<number> {
  const store = openStateStore();
  await offerHere(store);
  ensureSession(tmux, sessionName, {
    board: igor('board'),
    cwd: process.cwd(),
  });
  applyConfig(tmux, configFile);
  installMend(tmux, sessionName, igor('mend'));
  startWorker(stateDir(), detachWorker);
  store.close();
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
