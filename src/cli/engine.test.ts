import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { git } from '../testing/index.ts';
import { createCli, specced, started } from './world.ts';

test('a machine runs claude until it says otherwise', async () => {
  const cli = createCli();
  expect((await cli.run('engine')).out).toBe('claude');
  expect((await cli.run('engine', 'pi')).out).toBe('engine: pi');
  expect((await cli.run('engine')).out).toBe('pi');
});

test('an unknown engine is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('engine', 'codex');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: engine must be claude or pi, not codex');
  const two = await cli.run('engine', 'claude', 'pi');
  expect(two.err).toBe('usage: igor engine [claude | pi]');
});

test('a pi machine without dangerous permissions works nothing', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('go', '1');
  await cli.run('engine', 'pi');
  const ran = await cli.run('work', '--once', '--project', basename(cli.repo));
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('pi has no sandbox yet');
  const shown = (await cli.run('show', '1')).out;
  expect(shown).toContain('at build');
  expect(shown).not.toContain('build →');
});

test('a pi machine builds the step through pi', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('go', '1');
  await cli.run('engine', 'pi');
  await cli.run('permissions', 'dangerous');
  const ran = await cli.run('work', '--once', '--project', basename(cli.repo));
  expect(ran.out).toBe('#1 build: success');
  const log = git(cli.repo, 'log', '--all', '-p');
  expect(log).toContain('+dark mode, by pi');
  expect(log).not.toContain('round 1');
});
