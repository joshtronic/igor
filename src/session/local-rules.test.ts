import { expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Engines } from '../machine/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';
import { planBrief } from './pi-session.ts';

async function promptOf(engine: Engines): Promise<string> {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-config-'));
  const setup = createSetup('', {
    configDir,
    rules: 'local',
  });
  appendFileSync(
    join(configDir, 'projects', basename(setup.repo), 'AGENTS.md'),
    '\nNever use semicolons.\n',
  );
  await openSession(
    {
      configDir,
      engine,
      bin: setup.bin,
      permissions: 'auto',
      piBin: setup.bin,
      stateDir: setup.stateDir,
      store: setup.store,
      workflow: changeWorkflow,
    },
    setup.itemId,
  );
  const args = setup.calls()[0] ?? [];
  return args.slice(args.indexOf('--append-system-prompt') + 1).join('\n');
}

test("a claude session gets a local project's rules", async () => {
  const prompt = await promptOf('claude');
  expect(prompt).toContain('keeps these rules on this machine');
  expect(prompt).toContain('Never use semicolons.');
});

test('a pi session gets the plan brief and the local rules', async () => {
  const prompt = await promptOf('pi');
  expect(prompt).toStartWith(planBrief);
  expect(prompt).toContain('Never use semicolons.');
});
