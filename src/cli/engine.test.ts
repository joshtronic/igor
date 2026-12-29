import { expect, test } from 'bun:test';
import { createCli } from './world.ts';

test('a machine runs pi until it says otherwise', async () => {
  const cli = createCli();
  expect((await cli.run('engine')).out).toBe('pi');
  expect((await cli.run('engine', 'claude')).out).toBe('engine: claude');
  expect((await cli.run('engine')).out).toBe('claude');
});

test('an unknown engine is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('engine', 'codex');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: engine must be claude or pi, not codex');
  const two = await cli.run('engine', 'claude', 'pi');
  expect(two.err).toBe('usage: igor engine [claude | pi]');
});
