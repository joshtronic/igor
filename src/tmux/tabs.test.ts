import { afterAll, expect, test } from 'bun:test';
import {
  applyConfig,
  configFile,
  ensureSession,
  openItem,
  sessionName,
  stopServer,
  tmuxOn,
} from './index.ts';

const server = `igor-tabs-${process.pid}`;

const tmux = tmuxOn(server);

afterAll(() => {
  stopServer(server);
});

function tabs(): string[] {
  return tmux([
    'list-windows',
    '-t',
    `=${sessionName}`,
    '-F',
    '#{E:@igor-tab}',
  ]).out.split('\n');
}

test('each tab leads with its window number, joined by a colon', () => {
  ensureSession(tmux, sessionName, {
    board: 'sleep 64',
    cwd: '/',
  });
  applyConfig(tmux, configFile);
  openItem(tmux, sessionName, {
    command: 'sleep 65',
    cwd: '/',
    itemId: 7,
    name: '#7 add login',
    sidebar: 'sleep 66',
  });
  const [overview = '', item = ''] = tabs();
  expect(overview).toContain(' 0:overview ');
  expect(item).toContain(' 1:#7 add login ');
});

test('no tab carries an emoji; the robot stays on the igor label', () => {
  const emoji = /\p{Extended_Pictographic}/u;
  expect(tabs().filter((tab) => emoji.test(tab))).toEqual([]);
  const bar = tmux([
    'show-options',
    '-v',
    '-t',
    `=${sessionName}:`,
    'status-format[0]',
  ]).out;
  expect(bar.match(new RegExp(emoji.source, 'gu'))).toEqual([
    '🤖',
  ]);
});
