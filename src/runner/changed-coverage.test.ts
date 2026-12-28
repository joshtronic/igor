import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import type { World } from './world.ts';
import { createWorld, provedOf } from './world.ts';

function reportAt(world: World, path: string): void {
  const file = join(world.repo, '.igor', 'config.json');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '"workflow":',
      `"coverage": ${JSON.stringify(path)},\n  "workflow":`,
    ),
  );
}

async function proved(world: World): Promise<unknown> {
  return (await provedOf(world)).coverage;
}

test("proof counts the changed lines the tests' report covers", async () => {
  const world = createWorld();
  writeAgents(world.repo, [
    "tests: printf 'SF:feature.txt\\nDA:1,1\\nend_of_record\\n' > lcov.info",
  ]);
  reportAt(world, 'lcov.info');
  expect(await proved(world)).toEqual({
    covered: 1,
    tracked: 1,
  });
});

test('proof says when there is no report to read', async () => {
  const world = createWorld();
  reportAt(world, 'missing.info');
  expect(await proved(world)).toBe('no report at missing.info');
  const other = createWorld();
  expect(await proved(other)).toBe('no coverage report set');
});
