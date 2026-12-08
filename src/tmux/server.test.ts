import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { socketPath, stopServer, tmuxOn } from './index.ts';

test('stopServer stops the server and removes its socket', () => {
  const name = `igor-server-${process.pid}`;
  tmuxOn(name)([
    'new-session',
    '-d',
    'sleep 60',
  ]);
  expect(existsSync(socketPath(name))).toBe(true);
  stopServer(name);
  expect(existsSync(socketPath(name))).toBe(false);
});

test('stopping a server that is not running is not an error', () => {
  expect(() => stopServer(`igor-none-${process.pid}`)).not.toThrow();
});

test('the socket lives under TMUX_TMPDIR when it is set', () => {
  expect(
    socketPath('x', {
      TMUX_TMPDIR: '/var/t',
    }),
  ).toBe(`/var/t/tmux-${process.getuid?.()}/x`);
});
