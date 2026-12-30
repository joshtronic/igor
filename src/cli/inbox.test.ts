import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { started } from './world.ts';

test('the inbox takes no options', async () => {
  const cli = await started();
  expect(await cli.run('inbox', '-p', basename(cli.repo))).toMatchObject({
    code: 2,
    err: 'usage: igor inbox',
  });
});
