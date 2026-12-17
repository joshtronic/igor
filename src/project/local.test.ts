import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  scratchRepo,
  scratchStore,
  withOrigin,
  writeAgents,
} from '../testing/index.ts';
import { initProject, readConfig } from './index.ts';

const scratch = scratchStore();

function local(): {
  configDir: string;
  rules: 'local';
} {
  return {
    configDir: mkdtempSync(join(tmpdir(), 'igor-config-')),
    rules: 'local',
  };
}

test('a local project reads its gates from the machine', () => {
  const repo = withOrigin(scratchRepo());
  const where = local();
  writeAgents(repo, [
    'lint: from the repo',
  ]);
  initProject(
    scratch.store(),
    repo,
    {
      lint: 'from the machine',
    },
    'github',
    where,
  );
  const { gates } = readConfig(repo, where.configDir);
  expect(gates.map((gate) => gate.cmd.at(-1))).toEqual([
    'from the machine',
  ]);
});

test('a repo project ignores rules for another machine folder', () => {
  const repo = withOrigin(scratchRepo());
  const where = local();
  initProject(scratch.store(), repo, {}, 'github', {
    configDir: where.configDir,
    rules: 'repo',
  });
  expect(readConfig(repo, where.configDir).gates).toEqual([]);
  expect(() => readConfig(repo, local().configDir)).not.toThrow();
});
