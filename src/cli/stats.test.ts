import { expect, test } from 'bun:test';
import { started } from './world.ts';

test('stats reads the last week and takes no options', async () => {
  const cli = await started();
  const all = await cli.run('stats');
  expect(all.out.split('\n').slice(0, 2)).toEqual([
    expect.stringMatching(/^Last 7 days, since \d{4}-\d\d-\d\d$/),
    'Items: 1 started · 0 merged · 0 abandoned',
  ]);
  for (const args of [
    [
      '--days',
      '3',
    ],
    [
      '--project',
      'repo',
    ],
  ]) {
    expect(await cli.run('stats', ...args)).toMatchObject({
      code: 2,
      err: 'usage: igor stats',
    });
  }
});
