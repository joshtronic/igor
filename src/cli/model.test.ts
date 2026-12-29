import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCli } from './world.ts';

test('each role uses the default until the machine names a model', async () => {
  const cli = createCli();
  expect((await cli.run('model')).out).toBe(
    'build: default\nreview: default\nsession: default\nadvise: default',
  );
  expect((await cli.run('model', 'build', 'ollama/qwen3:8b')).out).toBe(
    'build: ollama/qwen3:8b',
  );
  expect((await cli.run('model', 'build')).out).toBe('ollama/qwen3:8b');
  await cli.run('model', 'review', 'github-copilot/gpt-5');
  await cli.run('model', 'build', 'default');
  expect((await cli.run('model')).out).toBe(
    'build: default\nreview: github-copilot/gpt-5\nsession: default\n'
      + 'advise: default',
  );
});

test('an unknown role, extra words or a bad config are refused', async () => {
  const cli = createCli();
  for (const args of [
    [
      'plan',
    ],
    [
      'build',
      'a',
      'b',
    ],
  ]) {
    expect((await cli.run('model', ...args)).err).toBe(
      'usage: igor model [build | review | session | advise] '
        + '[<provider/model> | default]',
    );
  }
  writeFileSync(join(cli.configDir, 'config.json'), '{"models":{"plan":"x"}}');
  expect((await cli.run('model')).err).toBe(
    'igor: models must map build, review, session, advise to a '
      + 'provider/model',
  );
});
