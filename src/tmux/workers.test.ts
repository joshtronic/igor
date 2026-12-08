import { afterAll, expect, test } from 'bun:test';
import { ensureSession, ensureWorkers, stopServer, tmuxOn } from './index.ts';

const server = `igor-workers-${process.pid}`;

const t = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

const overview = {
  board: 'sleep 63',
  cwd: '/',
};

function windows(session: string): string[] {
  return t([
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
  ensureSession(t, 'one', overview);
  ensureWorkers(t, 'one', workers);
  ensureWorkers(t, 'one', workers);
  expect(windows('one')).toEqual([
    'overview|/|0',
    '[api] worker|/usr|0',
    '[site] worker|/|0',
  ]);
});

test('a worker that exits keeps its window, so it is not reopened', () => {
  ensureSession(t, 'two', overview);
  const quits = [
    {
      command: 'true',
      cwd: '/',
      name: 'api',
    },
  ];
  ensureWorkers(t, 'two', quits);
  Bun.sleepSync(300);
  ensureWorkers(t, 'two', quits);
  expect(windows('two').slice(1)).toEqual([
    '[api] worker||1',
  ]);
});
