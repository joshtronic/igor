import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import type { Where } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { scratchRepo, withOrigin } from '../testing/index.ts';

export type Setup = {
  bin: string;
  calls: () => string[][];
  itemId: number;
  repo: string;
  stateDir: string;
  store: Store;
};

function callsIn(log: string): string[][] {
  return readFileSync(log, 'utf8')
    .split('--\n')
    .filter(Boolean)
    .map((c) => c.trimEnd().split('\n'));
}

export function createSetup(script: string, where?: Partial<Where>): Setup {
  const dir = mkdtempSync(join(tmpdir(), 'igor-session-'));
  const stateDir = join(dir, 'state');
  const store = openStore(stateDir);
  const repo = withOrigin(scratchRepo());
  const project = initProject(
    store,
    repo,
    {
      tests: 'true',
    },
    'github',
    where,
  );
  const itemId = createItem(store, project.id, 'Reminders\n\nNudge me later.');
  const log = join(dir, 'calls');
  const bin = join(dir, 'pi');
  writeFileSync(
    bin,
    `#!/bin/sh\nprintf '%s\\n' "$(pwd -P)" "$@" "--" >> '${log}'\n${script}\n`,
  );
  chmodSync(bin, 0o755);
  return {
    bin,
    itemId,
    repo,
    stateDir,
    store,
    calls: (): string[][] => callsIn(log),
  };
}
