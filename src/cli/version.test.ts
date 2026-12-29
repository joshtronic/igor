import { expect, test } from 'bun:test';
import { igorVersion } from '../machine/index.ts';
import { createCli } from './world.ts';

test('version and --version print the running version', async () => {
  const cli = createCli();
  for (const name of [
    'version',
    '--version',
  ]) {
    expect(await cli.run(name)).toMatchObject({
      code: 0,
      out: `igor ${igorVersion()}`,
    });
  }
});
