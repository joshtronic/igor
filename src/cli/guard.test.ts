import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { routingFix } from '../advise/index.ts';
import type { Cli } from './world.ts';
import { specced, started } from './world.ts';

async function built(isRouted: boolean): Promise<string> {
  const cli: Cli = await started();
  await cli.run('model', 'build', 'openrouter/deepseek/deepseek-v4');
  if (isRouted) {
    mkdirSync(cli.piAgentDir, {
      recursive: true,
    });
    writeFileSync(join(cli.piAgentDir, 'models.json'), routingFix);
  }
  specced(cli);
  await cli.run('go', '1');
  await cli.run('work', '--once');
  return (await cli.run('show', '1')).out;
}

test('a build on openrouter stops without the routing it needs', async () => {
  expect(await built(false)).toContain(
    'stuck: build run failed: auth_failed: '
      + "pi's models.json must send openrouter to "
      + 'https://us.openrouter.ai/api/v1',
  );
});

test('a build on routed openrouter with a limited key runs', async () => {
  expect(await built(true)).toContain('build → gates (success)');
});
