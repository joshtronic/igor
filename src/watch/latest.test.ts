import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { logFor } from './index.ts';

const scratch = scratchStore();

test('the latest run log is the one with the highest number', () => {
  const id = itemAt(scratch, changeWorkflow, []);
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-logs-'));
  const dir = join(stateDir, 'logs', String(id));
  mkdirSync(dir, {
    recursive: true,
  });
  for (const name of [
    '2-build.jsonl',
    '10-build.jsonl',
    '9-build.jsonl',
    'notes.txt',
  ]) {
    writeFileSync(join(dir, name), '');
  }
  expect(logFor(scratch.store(), changeWorkflow, stateDir, id)).toBe(
    join(dir, '10-build.jsonl'),
  );
});
