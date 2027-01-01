import { expect, test } from 'bun:test';
import { writeAgents } from '../testing/index.ts';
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
  const lines = (await cli.run('doctor')).out.split('\n');
  expect(lines.some((line) => line.includes(differs))).toBe(false);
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
