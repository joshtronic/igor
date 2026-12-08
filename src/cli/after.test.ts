import { expect, test } from 'bun:test';
import { started } from './world.ts';

test('after makes an item wait for another, and show says so', async () => {
  const c = await started();
  await c.run('idea', 'Add a footer');
  expect((await c.run('after', '2', '1')).out).toBe('#2 after #1');
  const shown = (await c.run('show', '2')).out;
  expect(shown).toContain('after #1');
  expect(shown).toMatch(/item\.after {2}#1/);
});

test('an idea can name the item it comes after', async () => {
  const c = await started();
  const ran = await c.run('idea', '--after', '1', 'Add a footer');
  expect(ran.out).toBe('#2 Add a footer (after #1)');
});

test('after needs two item numbers', async () => {
  const c = await started();
  const ran = await c.run('after', '1', 'soon');
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('after <id> <other id>');
});
