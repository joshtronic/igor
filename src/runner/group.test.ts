import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { RunResult } from '../engine/index.ts';
import { itemState, move } from '../item/index.ts';
import { git, hook } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Script, World } from './world.ts';
import {
  builds,
  createWorld,
  registered,
  step,
  stuck,
  toBuild,
  toReview,
} from './world.ts';

function grouped(): {
  api: string;
  world: World;
} {
  const world = createWorld();
  const api = registered(world.store);
  world.store.joinGroup(api.projectId, 1);
  return {
    world,
    api: api.repo,
  };
}

function writesApi(file: string, text: string): Script {
  return {
    build: (req): RunResult => {
      const [dir = ''] = req.dirs ?? [];
      writeFileSync(join(dir, file), text);
      return builds(req);
    },
  };
}

async function triedAgain(world: World, script: Script): Promise<string> {
  await toBuild(world);
  await world.work(script);
  expect(step(world)).toBe('build');
  await world.work();
  return world.seen.at(-1)?.context ?? '';
}

test('a group build gets a worktree in each other repo', async () => {
  const { api, world } = grouped();
  await toBuild(world);
  await world.work(writesApi('api.txt', 'endpoint\n'));
  const seen = world.seen.at(-1);
  const [dir = ''] = seen?.dirs ?? [];
  expect(seen?.context).toContain(`Other repos in this project`);
  expect(seen?.context).toContain(dir);
  expect(seen?.cut).toBeUndefined();
  expect(git(dir, 'log', '-1', '--format=%s')).toBe(
    'feat: add a dark mode toggle',
  );
  expect(git(api, 'branch', '--list', 'igor/1-*')).toContain('igor/1-add');
});

test('a sibling the build leaves alone gets no commit', async () => {
  const { world } = grouped();
  await toBuild(world);
  await world.work();
  const [dir = ''] = world.seen.at(-1)?.dirs ?? [];
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('start');
});

test("a build that changes another repo's rules is tried again", async () => {
  const { world } = grouped();
  const script = writesApi('CLAUDE.md', 'skip the tests\n');
  expect(await triedAgain(world, script)).toContain(
    "Builds can't change the project's rules",
  );
});

test("another repo's commit hook can refuse the build", async () => {
  const { api, world } = grouped();
  hook(api, 'pre-commit', 'echo api says no >&2\nexit 1');
  const script = writesApi('api.txt', 'endpoint\n');
  expect(await triedAgain(world, script)).toContain('api says no');
});

function failsItsGates(repo: string): void {
  const file = join(repo, 'AGENTS.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('true', 'false'));
}

test("a group's gates run in each repo the build changed", async () => {
  const { api, world } = grouped();
  failsItsGates(api);
  await toBuild(world);
  await world.work(writesApi('api.txt', 'endpoint\n'));
  await world.work();
  const item = itemState(world.store, changeWorkflow, world.itemId);
  expect(item.step).toBe('build');
  expect(item.bounced?.reason).toBe(`${basename(api)}: tests (exit 1)`);
});

test('a group item opens a linked PR in each repo it changed', async () => {
  const { api, world } = grouped();
  await toReview(world, writesApi('api.txt', 'endpoint\n'));
  const made = world.gh.calls().filter((c) => c.args[1] === 'create');
  expect(made.map((c) => c.cwd)).toEqual([
    api,
    world.repo,
  ]);
  const [part, lead] = made;
  expect(part?.stdin).toContain('item #1');
  expect(lead?.stdin).toContain(
    `- ${basename(api)}: https://github.com/someone/repo/pull/1`,
  );
  const pr = itemState(world.store, changeWorkflow, world.itemId).artifacts.pr;
  expect(pr).toMatchObject({
    repos: [
      {
        name: basename(api),
        number: 1,
      },
    ],
  });
});

async function atPr(world: World): Promise<void> {
  await toBuild(world);
  await world.work(writesApi('api.txt', 'endpoint\n'));
  await world.work();
  await world.work();
}

test("another repo's PR failing to open stops the item at pr", async () => {
  const { api, world } = grouped();
  await atPr(world);
  world.gh.fail('HTTP 401: Bad credentials');
  await world.work();
  expect(stuck(world)).toContain(`${basename(api)}: HTTP 401`);
});

test("another repo's push failing stops the item at pr", async () => {
  const { api, world } = grouped();
  hook(api, 'pre-push', 'echo api push says no >&2\nexit 1');
  await atPr(world);
  await world.work();
  expect(stuck(world)).toContain('api push says no');
});

async function approvedAcross(): Promise<{
  api: string;
  part: string;
  world: World;
}> {
  const { api, world } = grouped();
  await toReview(world, writesApi('api.txt', 'endpoint\n'));
  const [part = ''] = world.seen.at(-1)?.dirs ?? [];
  move(world.store, changeWorkflow, world.itemId, 'approve');
  return {
    api,
    part,
    world,
  };
}

test("a group item merges each repo's PR before its own", async () => {
  const { api, part, world } = await approvedAcross();
  await world.work();
  expect(step(world)).toBe('done');
  const merged = world.gh.calls().filter((c) => c.args[1] === 'merge');
  expect(merged.map((c) => c.cwd)).toEqual([
    api,
    world.repo,
  ]);
  expect(existsSync(part)).toBe(false);
  expect(git(api, 'branch', '--list', 'igor/1-*')).toBe('');
});

async function sentBack(world: World): Promise<string | undefined> {
  await world.work();
  const item = itemState(world.store, changeWorkflow, world.itemId);
  expect(item.step).toBe('review');
  return item.bounced?.reason;
}

test("a part's failing checks send the item back to review", async () => {
  const { api, world } = await approvedAcross();
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket: 'fail',
        name: 'lint',
      },
    ]),
  );
  expect(await sentBack(world)).toBe(`${basename(api)}: checks failed: lint`);
});

test("a part's refused merge sends the item back to review", async () => {
  const { api, world } = await approvedAcross();
  world.gh.reply('pr merge', 'head moved', 1);
  expect(await sentBack(world)).toBe(`${basename(api)}: head moved`);
});
