import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { createCli, specced, started } from './world.ts';

test('work --project works only the project it names', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('approve', '1');
  const ran = await cli.run('work', '--once', '--project', basename(cli.repo));
  expect(ran.out).toBe('#1 build: success');
});

test('work --project with an unknown name is refused', async () => {
  const cli = await started();
  const ran = await cli.run('work', '--once', '--project', 'nope');
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('no project named nope');
});

test('plain work hands each project to a worker of its own', async () => {
  const names: string[] = [];
  const cli = createCli(undefined, {
    start: (name) => {
      names.push(name);
      return {
        exited: Promise.resolve(0),
        kill: (): undefined => undefined,
        streams: [],
      };
    },
  });
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  await expect(cli.run('work')).rejects.toBe('stop');
  expect(names).toEqual([
    basename(cli.repo),
  ]);
});
