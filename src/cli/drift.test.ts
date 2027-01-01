import { expect, test } from 'bun:test';
import { writeAgents, writeConfigFile } from '../testing/index.ts';
import { specced, started, work } from './world.ts';

function drifted(repo: string): void {
  writeAgents(repo, [
    'tests: false',
  ]);
}

const differs = "AGENTS.md's gates differ from ";

test('AGENTS.md does not change doctor output', async () => {
  const cli = await started();
  drifted(cli.repo);
  writeConfigFile(
    cli.repo,
    JSON.stringify({
      forge: 'github',
      gates: {
        lint: 'true',
      },
    }),
    cli.configDir,
  );
  const { out } = await cli.run('doctor');
  expect(out).toContain('has no tests gate');
  expect(out).not.toContain(differs);
});

test('an item does not record gate drift from AGENTS.md', async () => {
  const cli = await started();
  drifted(cli.repo);
  await cli.run('idea', 'Add a dark mode');
  specced(cli);
  await cli.run('go', '1');
  await work(cli, 2);
  const shown = (await cli.run('show', '1')).out.split('\n');
  const notes = shown.filter((line) => line.includes('project.warned'));
  expect(notes).toHaveLength(0);
});
