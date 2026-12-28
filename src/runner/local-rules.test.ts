import { expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createWorld, toBuild } from './world.ts';

test("a local project's rules go with every run's brief", async () => {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-config-'));
  const world = createWorld({
    configDir,
    rules: 'local',
  });
  appendFileSync(
    join(configDir, 'projects', basename(world.repo), 'AGENTS.md'),
    '\nNever use semicolons.\n',
  );
  await toBuild(world);
  await world.work();
  const brief = world.seen.at(-1)?.brief ?? '';
  expect(brief).toStartWith('You build.');
  expect(brief).toContain('keeps these rules on this machine');
  expect(brief).toContain('Never use semicolons.');
});
