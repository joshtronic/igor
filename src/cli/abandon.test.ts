import { expect, test } from 'bun:test';
import { started, work } from './world.ts';

test('abandon closes out an item and show says why', async () => {
  const c = await started();
  await work(c, 1);
  const ran = await c.run('abandon', '1', 'not', 'now');
  expect(ran.out).toBe('#1 abandoned');
  const shown = (await c.run('show', '1')).out;
  expect(shown).toContain('at approve · abandoned');
  expect(shown).toContain('abandoned: not now');
  expect((await c.run('inbox')).out).toBe('nothing needs you');
});

test('abandon takes --delete-branch anywhere after the id', async () => {
  const c = await started();
  await work(c, 1);
  const ran = await c.run('abandon', '1', '--delete-branch', 'not', 'now');
  expect(ran.out).toBe('#1 abandoned');
  expect((await c.run('show', '1')).out).toContain('abandoned: not now');
});

test('abandon without a reason shows its usage', async () => {
  const c = await started();
  const ran = await c.run('abandon', '1');
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('abandon <id> <reason> [--delete-branch]');
});
