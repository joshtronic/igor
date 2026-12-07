import { expect, test } from 'bun:test';
import { started, work } from './world.ts';

test('shelve pauses an item, resume picks it back up', async () => {
  const c = await started();
  await work(c, 1);
  expect((await c.run('shelve', '1', 'after', 'launch')).out).toBe(
    '#1 shelved',
  );
  const shown = (await c.run('show', '1')).out;
  expect(shown).toContain('at approve · shelved');
  expect(shown).toContain('shelved: after launch');
  expect(shown).toContain('item.shelved  after launch');
  expect((await c.run('inbox')).out).toBe('nothing needs you');
  expect((await c.run('resume', '1')).out).toBe('#1 resumed at approve');
  expect((await c.run('show', '1')).out).toContain(
    'at approve · with operator',
  );
});

test('restore brings an abandoned item back', async () => {
  const c = await started();
  await work(c, 1);
  await c.run('abandon', '1', 'not', 'now');
  expect((await c.run('restore', '1')).out).toBe('#1 restored at approve');
  const shown = (await c.run('show', '1')).out;
  expect(shown).toContain('at approve · with operator');
  expect(shown).toContain('item.restored  at approve');
});

test('the stop commands show their usage when short of words', async () => {
  const c = await started();
  for (const [args, line] of [
    [
      [
        'shelve',
        '1',
      ],
      'shelve <id> <reason>',
    ],
    [
      [
        'resume',
      ],
      'resume <id>',
    ],
    [
      [
        'restore',
      ],
      'restore <id>',
    ],
  ] as const) {
    const ran = await c.run(...args);
    expect(ran.code).toBe(2);
    expect(ran.err).toContain(line);
  }
});
