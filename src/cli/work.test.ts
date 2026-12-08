import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { cli, started } from './world.ts';

test('work --project works only the project it names', async () => {
  const c = await started();
  const ran = await c.run('work', '--once', '--project', basename(c.repo));
  expect(ran.out).toBe('#1 shape: success');
});

test('work --project with an unknown name is refused', async () => {
  const c = await started();
  const ran = await c.run('work', '--once', '--project', 'nope');
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('no project named nope');
});

test('plain work hands each project to a worker of its own', async () => {
  const names: string[] = [];
  const c = cli(undefined, (name) => {
    names.push(name);
    return {
      exited: Promise.resolve(0),
      kill: (): undefined => undefined,
      streams: [],
    };
  });
  await c.run('init', c.repo, '--forge', 'github', '--gate', 'tests=true');
  await expect(c.run('work')).rejects.toBe('stop');
  expect(names).toEqual([
    basename(c.repo),
  ]);
});
