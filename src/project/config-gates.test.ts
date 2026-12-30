import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import { readGates } from './agents.ts';
import { configGates, placeGates, storedGates } from './config-gates.ts';
import type { Home } from './home.ts';

function home(): Home {
  const dir = mkdtempSync(join(tmpdir(), 'igor-home-'));
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, '{"forge":"github"}\n');
  return {
    configFile,
    agentsDir: dir,
  };
}

test('config gates map each known role to one command', () => {
  expect(
    configGates(
      {
        fast: ' lint {files} ',
        tests: 'make test',
      },
      'c.json',
    ),
  ).toEqual({
    fast: 'lint {files}',
    tests: 'make test',
  });
  for (const [value, why] of [
    [
      [],
      'gates must map each role to its command',
    ],
    [
      {
        build: 'make',
      },
      'unknown gate role build',
    ],
    [
      {
        tests: ' ',
      },
      'bad gate tests',
    ],
    [
      {
        lint: 'x {files}',
      },
      'only fast takes {files}',
    ],
  ] as const) {
    expect(() => configGates(value, 'c.json')).toThrow(`c.json: ${why}`);
  }
});

test('new gates go to the config only, never to AGENTS.md', () => {
  const at = home();
  placeGates(at, {
    tests: 'make test',
  })();
  expect(storedGates(at.configFile)).toEqual({
    tests: 'make test',
  });
  expect(readFileSync(at.configFile, 'utf8')).toContain('"forge": "github"');
  expect(existsSync(join(at.agentsDir, 'AGENTS.md'))).toBe(false);
});

test("AGENTS.md's gates seed a config that has none, untouched", () => {
  const at = home();
  writeAgents(at.agentsDir, [
    'lint: x',
  ]);
  const agents = readFileSync(join(at.agentsDir, 'AGENTS.md'), 'utf8');
  placeGates(at, {})();
  expect(readFileSync(join(at.agentsDir, 'AGENTS.md'), 'utf8')).toBe(agents);
  expect(storedGates(at.configFile)).toEqual({
    lint: 'x',
  });
});

test('a config with gates keeps them and refuses new ones', () => {
  const at = home();
  placeGates(at, {
    lint: 'x',
  })();
  placeGates(at, {})();
  expect(storedGates(at.configFile)).toEqual({
    lint: 'x',
  });
  expect(() =>
    placeGates(at, {
      lint: 'y',
    }),
  ).toThrow(`${at.configFile} already has gates; change them there`);
});

test('a project with no gates anywhere gets an empty set', () => {
  const at = home();
  placeGates(at, {})();
  expect(storedGates(at.configFile)).toEqual({});
  expect(() => readGates(at.agentsDir)).toThrow('no AGENTS.md');
});
