import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import type { World } from './world.ts';
import {
  step,
  stuck,
  toBuild,
  workflow as w,
  createWorld as world,
} from './world.ts';

const branch = 'igor/1-add-a-dark-mode';

async function toPr(x: World): Promise<void> {
  await toBuild(x);
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  expect(step(x)).toBe('pr');
}

function remoteHead(x: World): string {
  return (
    git(x.repo, 'ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]
    ?? ''
  );
}

test('after proof, Igor pushes the branch and opens a PR', async () => {
  const x = world();
  await toPr(x);
  expect(await x.work()).toMatchObject({
    outcome: 'success',
    step: 'pr',
  });
  expect(step(x)).toBe('review');
  expect(remoteHead(x)).toBe(git(x.repo, 'rev-parse', branch));
  const create = x.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.args).toEqual([
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    branch,
    '--title',
    'Add a dark mode',
    '--body-file',
    '-',
  ]);
  expect(create?.stdin).toContain('A dark mode');
  expect(itemState(x.store, w, x.itemId).artifacts.pr).toEqual({
    number: 1,
    url: 'https://github.com/someone/repo/pull/1',
  });
});

test('a pushback lands as new commits on the same PR', async () => {
  const x = world();
  await toPr(x);
  await x.work();
  const first = remoteHead(x);
  pushBack(x.store, w, x.itemId, 'too dark');
  for (let i = 0; i < 4; i += 1) {
    await x.work({
      build: (req) => {
        writeFileSync(join(req.cwd, 'feature.txt'), 'dimmer\n');
        return {
          artifact: {
            commit: 'fix: dim the dark mode',
            pushbacks: [
              {
                id: 1,
                name: 'feature.test.ts',
                reason: 'the shade is tested',
                resolution: 'check',
              },
            ],
            summary: 'Dimmer.',
          },
          log: req.logPath,
          result: 'success',
        };
      },
    });
  }
  expect(step(x)).toBe('review');
  expect(git(x.repo, 'merge-base', '--is-ancestor', first, remoteHead(x))).toBe(
    '',
  );
  expect(remoteHead(x)).not.toBe(first);
  const verbs = x.gh.calls().map((c) => c.args.slice(1, 3).join(' '));
  expect(verbs.filter((v) => v.startsWith('create'))).toHaveLength(1);
  expect(verbs).toContain('edit 1');
});

test('main moving after the gates sends the item back to them', async () => {
  const x = world();
  await toPr(x);
  mainMoves(x.repo, 'other.txt', 'other\n');
  expect(await x.work()).toMatchObject({
    outcome: 'behind',
    reason: 'main moved; bringing the branch up to date',
    step: 'pr',
  });
  expect(step(x)).toBe('gates');
  expect(stuck(x)).toBeNull();
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  expect(step(x)).toBe('review');
  expect(git(x.repo, 'show', `origin/${branch}:other.txt`)).toBe('other');
});

test('a push the remote refuses stops the item at pr, saying why', async () => {
  const x = world();
  await toPr(x);
  const origin = git(x.repo, 'remote', 'get-url', 'origin');
  const hook = join(origin, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "branch is protected" >&2\nexit 1\n');
  Bun.spawnSync([
    'chmod',
    '+x',
    hook,
  ]);
  expect((await x.work())?.outcome).toBe('recorded');
  expect(step(x)).toBe('pr');
  expect(stuck(x)).toContain('branch is protected');
  expect(x.gh.calls()).toEqual([]);
});

test('gh failing stops the item at pr, with its output', async () => {
  const x = world();
  await toPr(x);
  x.gh.fail('HTTP 401: Bad credentials');
  expect((await x.work())?.outcome).toBe('recorded');
  expect(stuck(x)).toContain('HTTP 401: Bad credentials');
});

test('a forge Igor cannot open PRs on yet stops the item at pr', async () => {
  const x = world();
  await toPr(x);
  const file = join(x.repo, '.igor', 'config.json');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('"github"', '"gitlab"'),
  );
  expect((await x.work())?.outcome).toBe('recorded');
  expect(stuck(x)).toContain("GitLab isn't supported yet");
});

test('an approved PR moves on to ship', async () => {
  const x = world();
  await toPr(x);
  await x.work();
  move(x.store, w, x.itemId, 'approve');
  expect(step(x)).toBe('ship');
});
