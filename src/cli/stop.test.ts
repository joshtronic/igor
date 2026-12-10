import { expect, test } from 'bun:test';
import { started, work } from './world.ts';

test('shelve pauses an item, resume picks it back up', async () => {
  const cli = await started();
  await work(cli, 1);
  expect((await cli.run('shelve', '1', 'after', 'launch')).out).toBe(
    '#1 shelved',
  );
  const shown = (await cli.run('show', '1')).out;
  expect(shown).toContain('at approve · shelved');
  expect(shown).toContain('shelved: after launch');
  expect(shown).toContain('item.shelved  after launch');
  expect((await cli.run('inbox')).out).toBe('nothing needs you');
  expect((await cli.run('resume', '1')).out).toBe('#1 resumed at approve');
  expect((await cli.run('show', '1')).out).toContain(
    'at approve · with operator',
  );
});

test('restore brings an abandoned item back', async () => {
  const cli = await started();
  await work(cli, 1);
  await cli.run('abandon', '1', 'not', 'now');
  expect((await cli.run('restore', '1')).out).toBe('#1 restored at approve');
  const shown = (await cli.run('show', '1')).out;
  expect(shown).toContain('at approve · with operator');
  expect(shown).toContain('item.restored  at approve');
});

test('the stop commands show their usage when short of words', async () => {
  const cli = await started();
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
    const ran = await cli.run(...args);
    expect(ran.code).toBe(2);
    expect(ran.err).toContain(line);
  }
});
