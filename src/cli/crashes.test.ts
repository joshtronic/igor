import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crashFile, crashFindings, writeCrash } from './crashes.ts';

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-crashes-'));
}

test('doctor names a worker crashing three times in a row or more', () => {
  const dir = stateDir();
  expect(crashFindings(dir)).toEqual([]);
  const at = Date.UTC(2_026, 11, 30, 6);
  writeCrash(crashFile(dir), 'api', {
    crashes: 2,
    retryAt: at,
  });
  writeCrash(crashFile(dir), 'site', {
    crashes: 3,
    retryAt: at,
  });
  expect(crashFindings(dir)).toEqual([
    {
      fix:
        'crashed 3 times in a row; next try at 2026-12-30T06:00:00.000Z; '
        + 'its log says why',
      isOk: false,
      isOptional: false,
      name: 'site worker',
    },
  ]);
});

test('a crash record that does not read is left out', () => {
  const dir = stateDir();
  writeFileSync(crashFile(dir), '{"api":{"crashes":"3"},"site":[]}\n');
  expect(crashFindings(dir)).toEqual([]);
  writeFileSync(crashFile(dir), '[]\n');
  expect(crashFindings(dir)).toEqual([]);
});
