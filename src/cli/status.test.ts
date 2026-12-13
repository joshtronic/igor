import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { ensureSession, openItem, stopServer, tmuxOn } from '../tmux/index.ts';
import type { Place } from './status.ts';
import { statusBar, watchWindow } from './status.ts';

const server = `igor-status-${process.pid}`;

const tmux = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

function setUp(session: string): {
  place: Place;
  store: Store;
} {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-status-'));
  ensureSession(tmux, session, {
    board: 'sleep 67',
    cwd: '/',
  });
  return {
    place: {
      session,
      stateDir,
      tmux,
      igor: (...args: string[]): string => `sleep 68 # ${args.join(' ')}`,
    },
    store: openStore(stateDir),
  };
}

function shown(session: string, format: string): string[] {
  return tmux([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    format,
  ]).out.split('\n');
}

test('the status bar refresh opens a worker window per project', () => {
  const { place, store } = setUp('one');
  store.addProject({
    name: 'api',
    path: '/usr',
  });
  statusBar(place, store, []);
  store.addProject({
    name: 'site',
    path: '/',
  });
  statusBar(place, store, []);
  expect(shown('one', '#{window_name}|#{pane_start_command}')).toEqual([
    'overview|"sleep 67"',
    '[api] worker|"sleep 68 # work --project api"',
    '[site] worker|"sleep 68 # work --project site"',
  ]);
});

test('the summary counts what needs you and what is working', () => {
  const { place, store } = setUp('two');
  statusBar(place, store, [
    {
      id: 1,
      status: 'stuck',
    },
    {
      id: 2,
      status: 'checking',
    },
  ]);
  expect(shown('two', '#{@igor-summary}')).toEqual([
    'needs you 1 · working 1',
  ]);
});

test('the refresh gives a window back the sidebar it lost', () => {
  const { place, store } = setUp('three');
  openItem(tmux, 'three', {
    command: 'sleep 69',
    cwd: '/',
    itemId: 4,
    name: '#4 brainstorm',
    sidebar: 'sleep 68 # sidebar',
  });
  const [, sidebar = ''] = tmux([
    'list-panes',
    '-s',
    '-t',
    '=three',
    '-F',
    '#{pane_id}',
  ]).out.split('\n');
  tmux([
    'kill-pane',
    '-t',
    sidebar,
  ]);
  statusBar(place, store, []);
  expect(
    tmux([
      'list-panes',
      '-t',
      '=three:1',
      '-F',
      '#{pane_start_command}:#{@igor-role}',
    ]).out.split('\n'),
  ).toEqual([
    '"sleep 68 # sidebar":sidebar',
    '"sleep 69":',
  ]);
});

test('a watch opens in a window of its own, the operator left put', () => {
  const { place, store } = setUp('four');
  const projectId = store.addProject({
    name: 'acme',
    path: '/',
  }).id;
  const id = createItem(store, projectId, 'Dark mode');
  expect(watchWindow(place, store, id)).toBe(`watching #${id} in a new window`);
  expect(watchWindow(place, store, id)).toBe(`#${id} is already being watched`);
  expect(shown('four', '#{window_active}|#{window_name}')).toEqual([
    '1|overview',
    `0|acme · #${id} Dark mode (watch)`,
  ]);
});
