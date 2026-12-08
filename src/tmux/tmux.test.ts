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
  stampWindows,
  stopServer,
  tmuxOn,
} from './index.ts';

const server = `igor-test-${process.pid}`;

const t = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

function windows(session: string): string[] {
  return t([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    '#{window_name}:#{window_panes}:#{?window_active,active,}',
  ]).out.split('\n');
}

function activePane(session: string): string {
  return t([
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
    name: `#${id} shape`,
    sidebar: 'sleep 62',
  };
}

test('ensureSession starts the overview once, one board pane', () => {
  ensureSession(t, 'one', overview);
  ensureSession(t, 'one', overview);
  expect(windows('one')).toEqual([
    'overview:1:active',
  ]);
});

test('openItem opens a named window with a sidebar on the left', () => {
  ensureSession(t, 'two', overview);
  openItem(t, 'two', item(7));
  expect(windows('two')).toEqual([
    'overview:1:',
    '#7 shape:2:active',
  ]);
  expect(activePane('two')).toBe('"sleep 61":0');
});

test('opening a live item goes to its window; others keep theirs', () => {
  ensureSession(t, 'three', overview);
  openItem(t, 'three', item(7));
  openItem(t, 'three', item(8));
  openItem(t, 'three', item(7));
  expect(windows('three')).toEqual([
    'overview:1:',
    '#7 shape:2:active',
    '#8 shape:2:',
  ]);
});

test('going to a live item focuses its session, not its sidebar', () => {
  ensureSession(t, 'seven', overview);
  openItem(t, 'seven', item(7));
  t([
    'select-pane',
    '-L',
    '-t',
    '=seven:',
  ]);
  openItem(t, 'seven', item(8));
  openItem(t, 'seven', item(7));
  expect(activePane('seven')).toBe('"sleep 61":0');
});

test('liveWindow knows which items have a window', () => {
  ensureSession(t, 'four', overview);
  openItem(t, 'four', item(7));
  expect(liveWindow(t, 'four', 7)).toMatch(/^@\d+$/);
  expect(liveWindow(t, 'four', 8)).toBeUndefined();
});

test('showOverview goes back to the overview window', () => {
  ensureSession(t, 'five', overview);
  openItem(t, 'five', item(7));
  showOverview(t, 'five');
  expect(windows('five')[0]).toBe('overview:1:active');
});

test('the selection is shared across the session', () => {
  ensureSession(t, 'six', overview);
  expect(selectedItem(t, 'six')).toBeUndefined();
  selectItem(t, 'six', 7);
  expect(selectedItem(t, 'six')).toBe(7);
});

test('going to an item window selects that item', () => {
  ensureSession(t, sessionName, overview);
  applyConfig(t, configFile);
  openItem(t, sessionName, item(9));
  expect(selectedItem(t, sessionName)).toBe(9);
  showOverview(t, sessionName);
  expect(selectedItem(t, sessionName)).toBe(9);
});

function folderOf(session: string): string {
  return t([
    'display-message',
    '-p',
    '-t',
    `=${session}:`,
    '#{session_path}',
  ]).out;
}

test('setFolder moves where new panes open, in that session only', () => {
  ensureSession(t, 'ten', overview);
  ensureSession(t, 'eleven', overview);
  setFolder(t, 'ten', '/tmp');
  expect(folderOf('ten')).toBe('/tmp');
  expect(folderOf('eleven')).toBe('/');
});

test('setFolder leaves no client attached', () => {
  ensureSession(t, 'twelve', overview);
  setFolder(t, 'twelve', '/tmp');
  expect(
    t([
      'list-clients',
    ]).out,
  ).toBe('');
});

test('the summary is set for the status bar', () => {
  ensureSession(t, 'nine', overview);
  setSummary(t, 'nine', 'needs you 2 · running 1');
  expect(
    t([
      'show-options',
      '-v',
      '-t',
      '=nine:',
      '@igor-summary',
    ]).out,
  ).toBe('needs you 2 · running 1');
});

test('windows are stamped with their item step', () => {
  ensureSession(t, 'eight', overview);
  openItem(t, 'eight', item(7));
  openItem(t, 'eight', item(8));
  stampWindows(t, 'eight', {
    7: 'approve',
    8: 'stuck',
  });
  expect(
    t([
      'list-windows',
      '-t',
      '=eight',
      '-F',
      '#{@igor-item}:#{@igor-step}',
    ]).out.split('\n'),
  ).toEqual([
    ':',
    '7:approve',
    '8:stuck',
  ]);
});

function everythingBut(session: string): string {
  return [
    t([
      'show-options',
      '-g',
    ]).out,
    t([
      'show-options',
      '-gw',
    ]).out,
    t([
      'show-options',
      '-s',
    ]).out,
    t([
      'list-keys',
    ]).out,
    t([
      'show-hooks',
      '-g',
    ]).out,
    t([
      'show-options',
      '-t',
      `=${session}:`,
    ]).out,
  ].join('\n');
}

test('the config changes only the igor session', () => {
  ensureSession(t, sessionName, overview);
  ensureSession(t, 'mine', overview);
  const before = everythingBut('mine');
  applyConfig(t, configFile);
  expect(everythingBut('mine')).toBe(before);
  expect(
    t([
      'show-options',
      '-t',
      `=${sessionName}:`,
    ]).out,
  ).toContain('status-format[0]');
});
