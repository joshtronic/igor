import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { itemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { writeAgents } from '../testing/index.ts';
import { grouped } from './group-world.ts';
import type { World } from './world.ts';
import { builds, lastMove, step, toBuild, workflow } from './world.ts';

function testsApi(req: RunRequest): RunResult {
  const [dir = ''] = req.dirs ?? [];
  writeFileSync(join(dir, 'api.txt'), 'endpoint\n');
  writeFileSync(join(dir, 'api.test.txt'), 'checks the api\n');
  return builds(req);
}

async function provedAcross(tests: string): Promise<World> {
  const { api, world } = grouped();
  writeAgents(api, [
    `tests: ${tests}`,
  ]);
  await toBuild(world);
  await world.work({
    build: testsApi,
  });
  await world.work();
  await world.work();
  return world;
}

function partsOf(world: World): unknown[] {
  const proof = itemState(world.store, workflow, world.itemId).artifacts.proof;
  return isRecord(proof) && isRecord(proof.parts)
    ? Object.values(proof.parts)
    : [];
}

test("another repo's new tests are proven red then green", async () => {
  const world = await provedAcross('test -f api.txt && ls');
  expect(partsOf(world)).toMatchObject([
    {
      added: [
        'api.test.txt',
      ],
      base: {
        ok: false,
      },
      head: {
        ok: true,
      },
    },
  ]);
  expect(step(world)).toBe('grade');
});

test("another repo's new test passing on its base goes back", async () => {
  const world = await provedAcross('ls');
  expect(step(world)).toBe('build');
  expect(lastMove(world)).toMatch(
    /: new tests pass on the base code: api\.test\.txt/,
  );
});
