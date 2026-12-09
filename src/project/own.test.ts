import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { readConfig } from './index.ts';

test('Igor is set up to build Igor', () => {
  expect(readConfig(join(import.meta.dir, '..', '..'))).toMatchObject({
    allowHosts: [
      'registry.npmjs.org',
    ],
    bodyCheck: [
      'bun',
      'checks/cli.ts',
      'pr-body',
      '{file}',
      '{sha}',
    ],
    defaultBranch: 'main',
    evidence: [
      'bun',
      'run',
      '--silent',
      'evidence',
      '{base}',
      '{head}',
    ],
    forge: 'github',
    gates: [
      {
        cmd: [
          'bun',
          'install',
          '--frozen-lockfile',
        ],
        name: 'install',
      },
      {
        cmd: [
          'bun',
          'run',
          'check',
        ],
        name: 'check',
      },
    ],
  });
});
