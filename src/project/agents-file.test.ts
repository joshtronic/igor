import { expect, test } from 'bun:test';
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import { gatesFrom, readGates, writeGates } from './agents.ts';

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'igor-agents-'));
}

test('readGates without AGENTS.md says to run init', () => {
  const dir = folder();
  expect(() => readGates(dir)).toThrow(
    `${join(dir, 'AGENTS.md')}: no AGENTS.md; run igor init`,
  );
});

test('writeGates starts AGENTS.md when there is none', () => {
  const dir = folder();
  writeGates(dir, {
    lint: 'make lint',
  });
  expect(readGates(dir)).toEqual({
    lint: 'make lint',
  });
});

test('writeGates writes through an AGENTS.md symlink', () => {
  const dir = folder();
  writeFileSync(join(dir, 'CLAUDE.md'), '# Rules\n');
  symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'));
  writeGates(dir, {
    tests: 'make test',
  });
  expect(lstatSync(join(dir, 'AGENTS.md')).isSymbolicLink()).toBe(true);
  expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toContain(
    '# Rules\n\n## Gates',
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
