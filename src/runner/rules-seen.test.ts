import { expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { isRecord } from '../json/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { World } from './world.ts';
import { createWorld, toReview, workflow } from './world.ts';

function seen(world: World): unknown[] {
  return world.store
    .events()
    .filter((e) => e.type === 'rules.seen')
    .map((e) => (isRecord(e.data) ? e.data.content : undefined));
}

test('local rules are kept each time their text changes', async () => {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-config-'));
  const world = createWorld({
    configDir,
    rules: 'local',
  });
  const file = join(configDir, 'projects', basename(world.repo), 'AGENTS.md');
  writeFileSync(file, '# Rules\n\nKeep functions short.\n');
  await toReview(world);
  const first = readFileSync(file, 'utf8');
  appendFileSync(file, '\nNever use semicolons.\n');
  pushBack(world.store, workflow, world.itemId, 'again');
  await world.work();
  expect(seen(world)).toEqual([
    first,
    readFileSync(file, 'utf8'),
  ]);
});
