import { afterAll, expect, test } from 'bun:test';
import type { Shown } from './index.ts';
import {
  applyConfig,
  askFocus,
  configFile,
  ensureSession,
  liveWindow,
  openItem,
  sessionName,
  showOverview,
  takeFocus,
  tmuxOn,
} from './index.ts';

const t = tmuxOn(`igor-test-${process.pid}`);

afterAll(() => {
  t([
    'kill-server',
  ]);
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

function item(id: number): Shown {
  return {
    command: 'sleep 61',
    cwd: '/',
    itemId: id,
    name: `#${id} shape`,
    sidebar: 'sleep 62',
  };
}

test('ensureSession starts the overview once', () => {
  ensureSession(t, 'one', 'sleep 60', '/');
  ensureSession(t, 'one', 'sleep 60', '/');
  expect(windows('one')).toEqual([
    'overview:1:active',
  ]);
});

test('openItem opens a named window with a sidebar on the left', () => {
  ensureSession(t, 'two', 'sleep 60', '/');
  openItem(t, 'two', item(7));
  expect(windows('two')).toEqual([
    'overview:1:',
    '#7 shape:2:active',
  ]);
  expect(activePane('two')).toBe('"sleep 61":0');
});

test('opening a live item goes to its window; others keep theirs', () => {
  ensureSession(t, 'three', 'sleep 60', '/');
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
  ensureSession(t, 'seven', 'sleep 60', '/');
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
  ensureSession(t, 'four', 'sleep 60', '/');
  openItem(t, 'four', item(7));
  expect(liveWindow(t, 'four', 7)).toMatch(/^@\d+$/);
  expect(liveWindow(t, 'four', 8)).toBeUndefined();
});

test('showOverview goes back to the overview window', () => {
  ensureSession(t, 'five', 'sleep 60', '/');
  openItem(t, 'five', item(7));
  showOverview(t, 'five');
  expect(windows('five')[0]).toBe('overview:1:active');
});

test('a focus request is taken once', () => {
  ensureSession(t, 'six', 'sleep 60', '/');
  expect(takeFocus(t, 'six')).toBeUndefined();
  askFocus(t, 'six', 7);
  expect(takeFocus(t, 'six')).toBe(7);
  expect(takeFocus(t, 'six')).toBeUndefined();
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
      'show-options',
      '-t',
      `=${session}:`,
    ]).out,
  ].join('\n');
}

test('the config changes only the igor session', () => {
  ensureSession(t, sessionName, 'sleep 60', '/');
  ensureSession(t, 'mine', 'sleep 60', '/');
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
