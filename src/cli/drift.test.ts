import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { specced, started, work } from './world.ts';

function drifted(repo: string): void {
  const agents = join(repo, 'AGENTS.md');
  writeFileSync(
    agents,
    readFileSync(agents, 'utf8').replace('tests: true', 'tests: false'),
  );
}

const differs = "AGENTS.md's gates differ from ";

test('doctor warns of drift without failing for it', async () => {
  const cli = await started();
  drifted(cli.repo);
  const lines = (await cli.run('doctor')).out.split('\n');
  const warned = lines.filter((line) => line.includes(differs));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toStartWith(`➖ ${basename(cli.repo)}: ${differs}`);
  expect(warned[0]).toEndWith(
    'tests is true in the config, false in AGENTS.md',
  );
});

test('an item notes drift once, however many runs it takes', async () => {
  const cli = await started();
  drifted(cli.repo);
  await cli.run('idea', 'Add a dark mode');
  specced(cli);
  await cli.run('go', '1');
  await work(cli, 2);
  const shown = (await cli.run('show', '1')).out.split('\n');
  const notes = shown.filter((line) => line.includes('project.warned'));
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain(differs);
});
