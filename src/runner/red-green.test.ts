import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { writeAgents } from '../testing/index.ts';
import type { Script, World } from './world.ts';
import { builds, createWorld, step, toBuild, workflow } from './world.ts';

const tested: Script = {
  build: (req: RunRequest): RunResult => {
    writeFileSync(join(req.cwd, 'impl.txt'), 'done\n');
    writeFileSync(join(req.cwd, 'a.test.txt'), 'checks impl\n');
    return builds(req);
  },
};

function redGreenOf(world: World): Record<string, unknown> {
  const proof = itemState(world.store, workflow, world.itemId).artifacts.proof;
  const found = isRecord(proof) ? proof.redGreen : undefined;
  return isRecord(found) ? found : {};
}

async function proved(world: World, tests: string): Promise<void> {
  writeAgents(world.repo, [
    `tests: ${tests}`,
  ]);
  await toBuild(world);
  await world.work(tested);
  await world.work();
  await world.work();
}

test('a new test fails on the base code and passes on the head', async () => {
  const world = createWorld();
  await proved(world, 'test -f impl.txt && ls');
  expect(redGreenOf(world)).toMatchObject({
    added: [
      'a.test.txt',
    ],
    base: {
      ok: false,
    },
    head: {
      ok: true,
    },
  });
  expect(step(world)).toBe('pr');
  expect(existsSync(join(world.stateDir, 'worktrees', '1-base'))).toBe(false);
});

test('a new test that passes on the base code goes back to build', async () => {
  const world = createWorld();
  await proved(world, 'ls');
  expect(redGreenOf(world)).toMatchObject({
    base: {
      ok: true,
    },
  });
  expect(step(world)).toBe('build');
  const moved = world.store
    .events({
      itemId: world.itemId,
    })
    .filter((e) => e.type === 'item.moved')
    .at(-1);
  expect(JSON.stringify(moved?.data)).toContain(
    'new tests pass on the base code: a.test.txt',
  );
});

test('a change with no new tests says so', async () => {
  const world = createWorld();
  await toBuild(world);
  for (let i = 0; i < 3; i += 1) {
    await world.work();
  }
  const proof = itemState(world.store, workflow, world.itemId).artifacts.proof;
  expect(isRecord(proof) ? proof.redGreen : undefined).toBe('no new tests');
});

test('a repo with no tests gate says so', async () => {
  const world = createWorld();
  writeAgents(world.repo, [
    'lint: true',
  ]);
  await toBuild(world);
  await world.work(tested);
  await world.work();
  await world.work();
  const proof = itemState(world.store, workflow, world.itemId).artifacts.proof;
  expect(isRecord(proof) ? proof.redGreen : undefined).toBe(
    'no tests in this repo',
  );
});
