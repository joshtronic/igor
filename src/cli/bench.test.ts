import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../testing/index.ts';
import type { Cli } from './world.ts';
import { createCli } from './world.ts';

async function withTask(): Promise<Cli> {
  const cli = createCli();
  git(cli.repo, 'checkout', '-q', '-b', 'topic');
  writeFileSync(join(cli.repo, 'dark.txt'), 'dark\n');
  writeFileSync(join(cli.repo, 'dark.test.sh'), 'test -f dark.txt\n');
  git(cli.repo, 'add', '-A');
  git(cli.repo, 'commit', '-q', '-m', 'work');
  git(cli.repo, 'checkout', '-q', 'main');
  git(cli.repo, 'merge', '-q', '--no-ff', '-m', 'feat: dark (#4)', 'topic');
  git(cli.repo, 'push', '-q', 'origin', 'main');
  await cli.run(
    'init',
    cli.repo,
    '--forge',
    'github',
    '--gate',
    'tests=sh dark.test.sh',
  );
  return cli;
}

test('igor bench mines, runs and scores the merged PRs', async () => {
  const cli = await withTask();
  expect((await cli.run('bench', 'mine')).out).toBe('1 task: #4');
  const ran = await cli.run('bench', 'run');
  expect(ran.code).toBe(0);
  expect(ran.out).toContain('#4 ✅ success');
  expect((await cli.run('bench')).out).toContain('| pi | 1 of 1 |');
});

test('a pi bench run is labelled with its model', async () => {
  const cli = await withTask();
  await cli.run('bench', 'run', '--model', 'xai/grok');
  expect((await cli.run('bench')).out).toContain('| pi xai/grok | 1 of 1 |');
});

test('bench takes only a model', async () => {
  const cli = await withTask();
  for (const args of [
    [
      'mine',
      '--count',
      '3',
    ],
    [
      'run',
      '--engine',
      'pi',
    ],
    [
      'run',
      '--model',
    ],
  ]) {
    expect(await cli.run('bench', ...args)).toMatchObject({
      code: 2,
      err: 'usage: igor bench [mine | run [--model <provider/model>]]',
    });
  }
});

test('bench outside a registered repo says so', async () => {
  const cli = createCli();
  const ran = await cli.run('bench', 'mine');
  expect(ran.code).not.toBe(0);
  expect(ran.err).toContain('not registered');
});

test('bench mines the default branch, wherever the checkout is', async () => {
  const cli = await withTask();
  git(cli.repo, 'checkout', '-q', '-b', 'older', 'HEAD~1');
  expect((await cli.run('bench', 'mine')).out).toBe('1 task: #4');
});
