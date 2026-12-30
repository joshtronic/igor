import { expect, test } from 'bun:test';
import { specced, started } from './world.ts';

test('abandon closes out an item and show says why', async () => {
  const cli = await started();
  specced(cli);
  const ran = await cli.run('abandon', '1', 'not', 'now');
  expect(ran.out).toBe('#1 abandoned');
  const shown = (await cli.run('show', '1')).out;
  expect(shown).toContain('at approve · abandoned');
  expect(shown).toContain('abandoned: not now');
  expect((await cli.run('inbox')).out).toBe('nothing needs you');
});

test('abandon has no option to delete the branch', async () => {
  const cli = await started();
  specced(cli);
  const ran = await cli.run('abandon', '1', '--delete-branch', 'not', 'now');
  expect(ran).toMatchObject({
    code: 2,
    err: 'usage: igor abandon <id> <reason>',
  });
  expect((await cli.run('show', '1')).out).not.toContain('abandoned');
});

test('abandon without a reason shows its usage', async () => {
  const cli = await started();
  const ran = await cli.run('abandon', '1');
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('abandon <id> <reason>');
});
