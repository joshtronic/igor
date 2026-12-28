import { expect, test } from 'bun:test';
import { started } from './world.ts';

test('stats reads one project or all of them', async () => {
  const cli = await started();
  const all = await cli.run('stats', '--days', '3');
  expect(all.out.split('\n').slice(0, 2)).toEqual([
    expect.stringMatching(/^Last 3 days, since \d{4}-\d\d-\d\d$/),
    'Items: 1 started · 0 merged · 0 abandoned',
  ]);
  const name = cli.repo.split('/').at(-1) ?? '';
  expect((await cli.run('stats', '--project', name)).out).toContain(
    'Items: 1 started',
  );
  expect(await cli.run('stats', '--project', 'nope')).toMatchObject({
    code: 1,
    err: 'no project named nope',
  });
  expect((await cli.run('stats', '--days', '0')).err).toBe(
    'usage: igor stats [--days <n>] [--project <name>]',
  );
});
