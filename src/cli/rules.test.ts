import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git } from '../testing/index.ts';
import { createCli } from './world.ts';

test('rules live in the repo until the machine says otherwise', async () => {
  const cli = createCli();
  expect((await cli.run('rules')).out).toBe('repo');
  expect((await cli.run('rules', 'local')).out).toBe('rules: local');
  expect((await cli.run('rules')).out).toBe('local');
});

test('an unknown rules home is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('rules', 'cloud');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: rules must be repo or local, not cloud');
  const two = await cli.run('rules', 'repo', 'local');
  expect(two.err).toBe('usage: igor rules [repo | local]');
});

test('on a local machine init writes nothing into the repo', async () => {
  const cli = createCli();
  await cli.run('rules', 'local');
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  const home = join(cli.configDir, 'projects', basename(cli.repo));
  expect(existsSync(join(home, 'config.json'))).toBe(true);
  expect(existsSync(join(home, 'AGENTS.md'))).toBe(false);
  expect(git(cli.repo, 'status', '--porcelain')).toBe('');
});

test('init --rules repo overrides a local machine', async () => {
  const cli = createCli();
  await cli.run('rules', 'local');
  const args = [
    'init',
    cli.repo,
    '--forge',
    'github',
    '--rules',
    'repo',
    '--gate',
    'tests=true',
  ];
  await cli.run(...args);
  expect(existsSync(join(cli.repo, '.igor', 'config.json'))).toBe(true);
  expect(existsSync(join(cli.configDir, 'projects'))).toBe(false);
});

test('init --rules takes repo or local only', async () => {
  const cli = createCli();
  expect((await cli.run('init', '--rules', 'cloud')).code).toBe(2);
});
