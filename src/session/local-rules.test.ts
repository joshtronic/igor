import { expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { changeWorkflow } from '../workflow/index.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';

async function promptOf(): Promise<string> {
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

test('a pi session gets the plan brief and the local rules', async () => {
  const prompt = await promptOf();
  expect(prompt).toMatch(
    /^This is a planning session: .* in \S+\/plans\/\d+\/,/,
  );
  expect(prompt).toContain('Never use semicolons.');
});
