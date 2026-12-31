import { expect, test } from 'bun:test';
import { scratchRepo, writeConfigFile } from '../testing/index.ts';
import { readConfig } from './index.ts';

test("Igor's own project config accepts external evidence settings", () => {
  const repo = scratchRepo();
  writeConfigFile(
    repo,
    JSON.stringify({
      allowHosts: [],
      bodyCheck: [
        'bun',
        'checks/cli.ts',
        'pr-body',
        '{file}',
        '{sha}',
      ],
      checks: [],
      defaultBranch: 'main',
      evidence: [
        'bun',
        'run',
        'ci-evidence',
        '{base}',
        '{head}',
      ],
      forge: 'github',
      gates: {
        tests: 'bun test',
      },
      workflow: 'change',
    }),
  );
  const config = readConfig(repo);
  expect(config.gates.length).toBeGreaterThan(0);
  expect(config.evidence?.length).toBeGreaterThan(0);
  expect(config.bodyCheck?.length).toBeGreaterThan(0);
});
