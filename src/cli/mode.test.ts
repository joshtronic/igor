import { expect, test } from 'bun:test';
import { createCli } from './world.ts';

test('a machine runs in personal mode until set to server', async () => {
  const cli = createCli();
  expect((await cli.run('mode')).out).toBe('personal');
  expect((await cli.run('mode', 'server')).out).toBe('mode: server');
  expect((await cli.run('mode')).out).toBe('server');
  expect((await cli.run('mode', 'server', 'now')).code).toBe(2);
});

test('a Mac stays in personal mode', async () => {
  const cli = createCli(undefined, {}, 'darwin');
  const ran = await cli.run('mode', 'server');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe(
    'igor: server mode runs Igor under systemd, which macOS does not '
      + 'have; a Mac runs Igor in personal mode',
  );
  expect((await cli.run('mode')).out).toBe('personal');
  expect((await cli.run('mode', 'personal')).out).toBe('mode: personal');
});

test('a mode is personal or server', async () => {
  const ran = await createCli().run('mode', 'cloud');
  expect(ran.err).toBe('igor: mode must be personal or server, not cloud');
});
