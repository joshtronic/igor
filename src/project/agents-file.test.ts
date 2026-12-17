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
import { gatesConfig, placeGates, readGates, writeGates } from './agents.ts';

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

test('gatesConfig runs each gate through the shell, fast apart', () => {
  const dir = folder();
  writeAgents(dir, [
    'fast: lint-files {files}',
    'lint: make lint && make check',
  ]);
  expect(gatesConfig(dir)).toEqual({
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

test('placeGates writes the gates when AGENTS.md has none', () => {
  const dir = folder();
  writeFileSync(join(dir, 'AGENTS.md'), '# Rules\n');
  placeGates(dir, {
    tests: 'make test',
  })();
  expect(readGates(dir)).toEqual({
    tests: 'make test',
  });
});

test('placeGates refuses new gates when AGENTS.md has some', () => {
  const dir = folder();
  writeAgents(dir, [
    'lint: x',
  ]);
  expect(() =>
    placeGates(dir, {
      lint: 'y',
    }),
  ).toThrow('AGENTS.md already has gates; change them there');
});

test('placeGates with no gates keeps the ones AGENTS.md has', () => {
  const dir = folder();
  writeAgents(dir, [
    'lint: x',
  ]);
  placeGates(dir, {})();
  expect(readGates(dir)).toEqual({
    lint: 'x',
  });
});
