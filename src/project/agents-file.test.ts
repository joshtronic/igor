import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import { gatesFrom, readGates } from './agents.ts';

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'igor-agents-'));
}

test('readGates without AGENTS.md says to run init', () => {
  const dir = folder();
  expect(() => readGates(dir)).toThrow(
    `${join(dir, 'AGENTS.md')}: no AGENTS.md; run igor init`,
  );
});

test('gatesFrom runs each gate through the shell, fast apart', () => {
  const dir = folder();
  writeAgents(dir, [
    'fast: lint-files {files}',
    'lint: make lint && make check',
  ]);
  expect(gatesFrom(readGates(dir))).toEqual({
    fast: 'lint-files {files}',
    gates: [
      {
        cmd: [
          'sh',
          '-c',
          'make lint && make check',
        ],
        name: 'lint',
      },
    ],
  });
});
