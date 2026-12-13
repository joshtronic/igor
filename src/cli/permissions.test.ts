import { expect, test } from 'bun:test';
import { createCli } from './world.ts';

test('permissions start at auto', async () => {
  const cli = createCli();
  expect(await cli.run('permissions')).toEqual({
    code: 0,
    err: '',
    out: 'auto',
  });
});

test('permissions sets the mode for the machine', async () => {
  const cli = createCli();
  expect((await cli.run('permissions', 'dangerous')).out).toBe(
    'permissions: dangerous',
  );
  expect((await cli.run('permissions')).out).toBe('dangerous');
});

test('an unknown permissions mode is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('permissions', 'yolo');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: permissions must be auto or dangerous, not yolo');
  expect((await cli.run('permissions')).out).toBe('auto');
});

test('permissions takes one mode at most', async () => {
  const cli = createCli();
  const ran = await cli.run('permissions', 'auto', 'dangerous');
  expect(ran.code).toBe(2);
  expect(ran.err).toBe('usage: igor permissions [auto | dangerous]');
});
