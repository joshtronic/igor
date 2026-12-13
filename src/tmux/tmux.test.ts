import { afterAll, expect, test } from 'bun:test';
import type { Shown } from './index.ts';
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
  stopServer,
  tmuxOn,
} from './index.ts';

const server = `igor-test-${process.pid}`;

const tmux = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

function windows(session: string): string[] {
  return tmux([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_name}:#{window_panes}:#{?window_active,active,}',
  ]).out.split('\n');
}

function activePane(session: string): string {
  return tmux([
    'display-message',
    '-p',
    '-t',
    `=${session}:`,
    '#{pane_start_command}:#{pane_at_left}',
  ]).out;
}

const overview = {
  board: 'sleep 63',
  cwd: '/',
};

function item(id: number): Shown {
  return {
    command: 'sleep 61',
    cwd: '/',
    itemId: id,
    name: `#${id} brainstorm`,
    sidebar: 'sleep 62',
  };
}

test('ensureSession starts the overview once, one board pane', () => {
  ensureSession(tmux, 'one', overview);
  ensureSession(tmux, 'one', overview);
  expect(windows('one')).toEqual([
    'overview:1:active',
  ]);
});

test('openItem opens a named window and leaves you where you are', () => {
  ensureSession(tmux, 'two', overview);
  openItem(tmux, 'two', item(7));
  expect(windows('two')).toEqual([
    'overview:1:active',
    '#7 brainstorm:2:',
  ]);
});

test('an item window has its session on the right of a sidebar', () => {
  ensureSession(tmux, 'eight', overview);
  openItem(tmux, 'eight', item(7));
  openItem(tmux, 'eight', item(7));
  expect(activePane('eight')).toBe('"sleep 61":0');
});

test('opening a live item goes to its window; others keep theirs', () => {
  ensureSession(tmux, 'three', overview);
  openItem(tmux, 'three', item(7));
  openItem(tmux, 'three', item(8));
  openItem(tmux, 'three', item(8));
  expect(windows('three')).toEqual([
    'overview:1:',
    '#7 brainstorm:2:',
    '#8 brainstorm:2:active',
  ]);
});

test('going to a live item focuses its session, not its sidebar', () => {
  ensureSession(tmux, 'seven', overview);
  openItem(tmux, 'seven', item(7));
  openItem(tmux, 'seven', item(7));
  tmux([
    'select-pane',
    '-L',
    '-t',
    '=seven:',
  ]);
  openItem(tmux, 'seven', item(8));
  openItem(tmux, 'seven', item(7));
  expect(activePane('seven')).toBe('"sleep 61":0');
});

test('liveWindow knows which items have a window', () => {
  ensureSession(tmux, 'four', overview);
  openItem(tmux, 'four', item(7));
  expect(liveWindow(tmux, 'four', 7)).toMatch(/^@\d+$/);
  expect(liveWindow(tmux, 'four', 8)).toBeUndefined();
});

test('showOverview goes back to the overview window', () => {
  ensureSession(tmux, 'five', overview);
  openItem(tmux, 'five', item(7));
  showOverview(tmux, 'five');
  expect(windows('five')[0]).toBe('overview:1:active');
});

test('the selection is shared across the session', () => {
  ensureSession(tmux, 'six', overview);
  expect(selectedItem(tmux, 'six')).toBeUndefined();
  selectItem(tmux, 'six', 7);
  expect(selectedItem(tmux, 'six')).toBe(7);
});

test('going to an item window selects that item', () => {
  ensureSession(tmux, sessionName, overview);
  applyConfig(tmux, configFile);
  openItem(tmux, sessionName, item(9));
  openItem(tmux, sessionName, item(9));
  expect(selectedItem(tmux, sessionName)).toBe(9);
  showOverview(tmux, sessionName);
  expect(selectedItem(tmux, sessionName)).toBe(9);
});

function folderOf(session: string): string {
  return tmux([
    'display-message',
    '-p',
    '-t',
    `=${session}:`,
    '#{session_path}',
  ]).out;
}

test('setFolder moves where new panes open, in that session only', () => {
  ensureSession(tmux, 'ten', overview);
  ensureSession(tmux, 'eleven', overview);
  setFolder(tmux, 'ten', '/tmp');
  expect(folderOf('ten')).toBe('/tmp');
  expect(folderOf('eleven')).toBe('/');
});

test('setFolder leaves no client attached', () => {
  ensureSession(tmux, 'twelve', overview);
  setFolder(tmux, 'twelve', '/tmp');
  expect(
    tmux([
      'list-clients',
    ]).out,
  ).toBe('');
});

test('the summary is set for the status bar', () => {
  ensureSession(tmux, 'nine', overview);
  setSummary(tmux, 'nine', 'needs you 2 · running 1');
  expect(
    tmux([
      'show-options',
      '-v',
      '-t',
      '=nine:',
      '@igor-summary',
    ]).out,
  ).toBe('needs you 2 · running 1');
});

function everythingBut(session: string): string {
  return [
    tmux([
      'show-options',
      '-g',
    ]).out,
    tmux([
      'show-options',
      '-gw',
    ]).out,
    tmux([
      'show-options',
      '-s',
    ]).out,
    tmux([
      'list-keys',
    ]).out,
    tmux([
      'show-hooks',
      '-g',
    ]).out,
    tmux([
      'show-options',
      '-t',
      `=${session}:`,
    ]).out,
  ].join('\n');
}

test('the config changes only the igor session', () => {
  ensureSession(tmux, sessionName, overview);
  ensureSession(tmux, 'mine', overview);
  const before = everythingBut('mine');
  applyConfig(tmux, configFile);
  expect(everythingBut('mine')).toBe(before);
  expect(
    tmux([
      'show-options',
      '-t',
      `=${sessionName}:`,
    ]).out,
  ).toContain('status-format[0]');
});
