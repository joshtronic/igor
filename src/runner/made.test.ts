import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { isRecord } from '../json/index.ts';
import { igorVersion } from '../machine/index.ts';
import { git, mainMoves } from '../testing/index.ts';
import { createWorld, toBuild } from './world.ts';

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

test('a build run records what made it', async () => {
  const world = createWorld();
  mainMoves(world.repo, 'AGENTS.md', '# Rules\n');
  git(world.repo, 'fetch', '-q', 'origin');
  await toBuild(world);
  await world.work();
  const run = world.store
    .events({
      itemId: world.itemId,
    })
    .findLast((e) => e.type === 'run.recorded');
  const made = isRecord(run?.data) ? run.data.made : undefined;
  expect(made).toEqual({
    brief: hashOf('You build.'),
    engine: 'fake',
    igor: igorVersion(),
    model: 'default',
    rules: hashOf('# Rules\n'),
  });
});
