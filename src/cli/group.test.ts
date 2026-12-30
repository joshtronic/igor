import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { groupOf } from '../project/index.ts';
import { openStore } from '../store/index.ts';
import { scratchRepo, withOrigin } from '../testing/index.ts';
import { createCli } from './world.ts';

test('init --into puts a repo in another project’s group', async () => {
  const cli = createCli();
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  const lead = basename(cli.repo);
  const api = withOrigin(scratchRepo());
  const joined = await cli.run(
    'init',
    api,
    '--forge',
    'github',
    '--into',
    lead,
    '--gate',
    'tests=true',
  );
  expect(joined.out).toEndWith(`grouped with ${lead}`);
  const store = openStore(cli.stateDir);
  const [web, other] = store.projects();
  expect(other && groupOf(store, other).map((p) => p.name)).toEqual([
    lead,
    basename(api),
  ]);
  expect(web && groupOf(store, web)).toHaveLength(2);
});

test('a repo in a joined project’s group joins its lead', async () => {
  const cli = createCli();
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  const [second, third] = [
    withOrigin(scratchRepo()),
    withOrigin(scratchRepo()),
  ];
  await cli.run(
    'init',
    second,
    '--forge',
    'github',
    '--into',
    basename(cli.repo),
    '--gate',
    'tests=true',
  );
  await cli.run(
    'init',
    third,
    '--forge',
    'github',
    '--into',
    basename(second),
    '--gate',
    'tests=true',
  );
  const store = openStore(cli.stateDir);
  const leads = store.projects().map((p) => p.leadId);
  expect(leads).toEqual([
    undefined,
    1,
    1,
  ]);
});

test('init --into an unknown project registers nothing', async () => {
  const cli = createCli();
  const ran = await cli.run('init', cli.repo, '--into', 'nope');
  expect(ran.err).toContain('no project named nope');
  expect(openStore(cli.stateDir).projects()).toEqual([]);
});
