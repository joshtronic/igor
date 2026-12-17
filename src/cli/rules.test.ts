import { expect, test } from 'bun:test';
import { createCli } from './world.ts';

test('rules live in the repo until the machine says otherwise', async () => {
  const cli = createCli();
  expect((await cli.run('rules')).out).toBe('repo');
  expect((await cli.run('rules', 'local')).out).toBe('rules: local');
  expect((await cli.run('rules')).out).toBe('local');
});

test('an unknown rules home is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('rules', 'cloud');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: rules must be repo or local, not cloud');
  const two = await cli.run('rules', 'repo', 'local');
  expect(two.err).toBe('usage: igor rules [repo | local]');
});
