import { afterAll, expect, test } from 'bun:test';
import {
  ensureSession,
  ensureWorkers,
  mendWindows,
  stopServer,
  tmuxOn,
} from './index.ts';

const server = `igor-workers-${process.pid}`;

const tmux = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

const overview = {
  board: 'sleep 63',
  cwd: '/',
};

function windows(session: string): string[] {
  return tmux([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_name}|#{pane_current_path}|#{pane_dead}',
  ]).out.split('\n');
}

const workers = [
  {
    command: 'sleep 64',
    cwd: '/usr',
    name: 'api',
  },
  {
    command: 'sleep 65',
    cwd: '/',
    name: 'site',
  },
];

test('each project gets one worker window, in its folder', () => {
  ensureSession(tmux, 'one', overview);
  ensureWorkers(tmux, 'one', workers);
  ensureWorkers(tmux, 'one', workers);
  expect(windows('one')).toEqual([
    'overview|/|0',
    '[api] worker|/usr|0',
    '[site] worker|/|0',
  ]);
});

test('a worker that exits keeps its window, so it is not reopened', () => {
  ensureSession(tmux, 'two', overview);
  const quits = [
    {
      command: 'true',
      cwd: '/',
      name: 'api',
    },
  ];
  ensureWorkers(tmux, 'two', quits);
  Bun.sleepSync(300);
  ensureWorkers(tmux, 'two', quits);
  expect(windows('two').slice(1)).toEqual([
    '[api] worker||1',
  ]);
});

test('mending leaves a worker window as it is', () => {
  ensureSession(tmux, 'three', overview);
  ensureWorkers(tmux, 'three', workers.slice(0, 1));
  mendWindows(tmux, 'three', 'sleep 66');
  mendWindows(tmux, 'three', 'sleep 66');
  expect(windows('three')).toEqual([
    'overview|/|0',
    '[api] worker|/usr|0',
  ]);
});
