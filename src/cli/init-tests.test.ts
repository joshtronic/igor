import { expect, test } from 'bun:test';
import { createCli } from './world.ts';

function initArgs(repo: string, ...rest: string[]): string[] {
  return [
    'init',
    repo,
    '--forge',
    'github',
    ...rest,
  ];
}

test('init refuses gates that run no tests', async () => {
  const cli = createCli();
  const ran = await cli.run(...initArgs(cli.repo, '--gate', 'lint=true'));
  expect(ran.code).toBe(1);
  expect(ran.err).toBe(
    'igor: no tests gate: Igor needs one to show a change works; '
      + 'add --gate tests=<command>',
  );
});

test('init has no way to skip the tests gate', async () => {
  const cli = createCli();
  const ran = await cli.run(
    ...initArgs(cli.repo, '--gate', 'lint=true', '--no-tests'),
  );
  expect(ran.code).toBe(2);
  expect(ran.err).not.toContain('--no-tests');
});

test('the config has no choice to live in the repo', async () => {
  const cli = createCli();
  const ran = await cli.run(
    ...initArgs(cli.repo, '--rules', 'repo', '--gate', 'tests=true'),
  );
  expect(ran.code).toBe(2);
  expect(ran.err).not.toContain('--rules');
  const rules = await cli.run('rules');
  expect(rules.code).toBe(2);
  expect(rules.err).not.toContain('rules');
});
