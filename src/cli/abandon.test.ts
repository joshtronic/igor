import { expect, test } from 'bun:test';
import { started, work } from './world.ts';

test('abandon closes out an item and show says why', async () => {
  const cli = await started();
  await work(cli, 1);
  const ran = await cli.run('abandon', '1', 'not', 'now');
  expect(ran.out).toBe('#1 abandoned');
  const shown = (await cli.run('show', '1')).out;
  expect(shown).toContain('at approve · abandoned');
  expect(shown).toContain('abandoned: not now');
  expect((await cli.run('inbox')).out).toBe('nothing needs you');
});

test('abandon takes --delete-branch anywhere after the id', async () => {
  const cli = await started();
  await work(cli, 1);
  const ran = await cli.run('abandon', '1', '--delete-branch', 'not', 'now');
  expect(ran.out).toBe('#1 abandoned');
  expect((await cli.run('show', '1')).out).toContain('abandoned: not now');
});

test('abandon without a reason shows its usage', async () => {
  const cli = await started();
  const ran = await cli.run('abandon', '1');
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('abandon <id> <reason> [--delete-branch]');
});
