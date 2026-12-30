import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCli } from './world.ts';

function initArgs(repo: string, ...rest: string[]): string[] {
  return [
    'init',
    repo,
    '--forge',
    'github',
    '--rules',
    'repo',
    ...rest,
  ];
}

test('init refuses gates that run no tests', async () => {
  const cli = createCli();
  const ran = await cli.run(...initArgs(cli.repo, '--gate', 'lint=true'));
  expect(ran.code).toBe(1);
  expect(ran.err).toBe(
    'igor: no tests gate: add --gate tests=<command>, '
      + 'or --no-tests to register without one',
  );
});

test('init --no-tests registers and keeps the choice', async () => {
  const cli = createCli();
  const ran = await cli.run(
    ...initArgs(cli.repo, '--gate', 'lint=true', '--no-tests'),
  );
  expect(ran.code).toBe(0);
  expect(
    readFileSync(join(cli.repo, '.igor', 'config.json'), 'utf8'),
  ).toContain('"noTests": true');
});

test('init takes --no-tests or a tests gate, not both', async () => {
  const cli = createCli();
  const ran = await cli.run(
    ...initArgs(cli.repo, '--gate', 'tests=true', '--no-tests'),
  );
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('--gate <role>=<command> [--no-tests]');
});
