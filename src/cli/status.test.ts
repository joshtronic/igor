import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { ensureSession, openItem, stopServer, tmuxOn } from '../tmux/index.ts';
import type { Place } from './status.ts';
import { statusBar } from './status.ts';

const server = `igor-status-${process.pid}`;

const t = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

function setUp(session: string): {
  place: Place;
  s: Store;
} {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-status-'));
  ensureSession(t, session, {
    board: 'sleep 67',
    cwd: '/',
  });
  return {
    place: {
      session,
      stateDir,
      t,
      igor: (...args: string[]): string => `sleep 68 # ${args.join(' ')}`,
    },
    s: openStore(stateDir),
  };
}

function shown(session: string, format: string): string[] {
  return t([
    'list-windows',
    '-t',
    `=${session}`,
    '-F',
    format,
  ]).out.split('\n');
}

test('the status bar refresh opens a worker window per project', () => {
  const { place, s } = setUp('one');
  s.addProject({
    name: 'api',
    path: '/usr',
  });
  statusBar(place, s, []);
  s.addProject({
    name: 'site',
    path: '/',
  });
  statusBar(place, s, []);
  expect(shown('one', '#{window_name}|#{pane_start_command}')).toEqual([
    'overview|"sleep 67"',
    '[api] worker|"sleep 68 # work --project api"',
    '[site] worker|"sleep 68 # work --project site"',
  ]);
});

test('the summary counts what needs you and what is working', () => {
  const { place, s } = setUp('two');
  statusBar(place, s, [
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
  const { place, s } = setUp('three');
  openItem(t, 'three', {
    command: 'sleep 69',
    cwd: '/',
    itemId: 4,
    name: '#4 shape',
    sidebar: 'sleep 68 # sidebar',
  });
  const [, sidebar = ''] = t([
    'list-panes',
    '-s',
    '-t',
    '=three',
    '-F',
    '#{pane_id}',
  ]).out.split('\n');
  t([
    'kill-pane',
    '-t',
    sidebar,
  ]);
  statusBar(place, s, []);
  expect(
    t([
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
