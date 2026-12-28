import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Shown } from './index.ts';
import {
  ensureSession,
  installMend,
  mendWindows,
  openItem,
  stopServer,
  tmuxOn,
} from './index.ts';

const server = `igor-sidebar-${process.pid}`;

const tmux = tmuxOn(server);

const alone = `${server}-alone`;

afterAll(() => {
  stopServer(server);
  stopServer(alone);
});

function item(id: number): Shown {
  return {
    command: 'sleep 61',
    cwd: '/',
    itemId: id,
    name: `#${id} brainstorm`,
    sidebar: 'sleep 62',
  };
}

function opened(session: string, shown: Shown, on = tmux): void {
  ensureSession(on, session, {
    board: 'sleep 63',
    cwd: '/',
  });
  openItem(on, session, shown);
}

function panes(session: string): string[] {
  return tmux([
    'list-panes',
    '-s',
    '-t',
    `=${session}`,
    '-F',
    '#{window_name}:#{@igor-role}:#{pane_at_left}',
  ]).out.split('\n');
}

function paneWith(session: string, role: string, on = tmux): string {
  return (
    on([
      'list-panes',
      '-s',
      '-t',
      `=${session}`,
      '-F',
      '#{pane_id} #{@igor-role}',
    ])
      .out.split('\n')
      .find((p) => p.endsWith(` ${role}`) && p.includes('%'))
      ?.split(' ')[0] ?? ''
  );
}

function kill(pane: string, on = tmux): void {
  on([
    'kill-pane',
    '-t',
    pane,
  ]);
}

async function didAppear(file: string): Promise<boolean> {
  for (let i = 0; i < 50 && !existsSync(file); i += 1) {
    await Bun.sleep(100);
  }
  return existsSync(file);
}

test('mending leaves a whole item window as it is', () => {
  opened('whole', item(7));
  mendWindows(tmux, 'whole', 'sleep 62');
  expect(
    tmux([
      'list-panes',
      '-s',
      '-t',
      '=whole',
      '-F',
      '#{pane_dead}',
    ]).out.split('\n'),
  ).toEqual([
    '0',
    '0',
    '0',
  ]);
});

test('a window that lost its sidebar gets it back on the left', () => {
  opened('one', item(7));
  kill(paneWith('one', 'sidebar'));
  mendWindows(tmux, 'one', 'sleep 62');
  expect(panes('one')).toEqual([
    'overview::1',
    '#7 brainstorm:sidebar:1',
    '#7 brainstorm::0',
  ]);
});

test('a window left with only its sidebar closes', () => {
  opened('two', item(8));
  const [, , session = ''] = tmux([
    'list-panes',
    '-s',
    '-t',
    '=two',
    '-F',
    '#{pane_id}',
  ]).out.split('\n');
  kill(session);
  mendWindows(tmux, 'two', 'sleep 62');
  expect(panes('two')).toEqual([
    'overview::1',
  ]);
});

test('killing a pane runs the mend command', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'igor-mend-')), 'ran');
  const only = tmuxOn(alone);
  opened('three', item(9), only);
  installMend(only, 'three', `touch ${file}`);
  kill(paneWith('three', 'sidebar', only), only);
  expect(await didAppear(file)).toBe(true);
});
