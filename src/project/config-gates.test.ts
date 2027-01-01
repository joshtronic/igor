import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import {
  configGates,
  noTestsGate,
  placeGates,
  storedGates,
} from './config-gates.ts';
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

test('new gates go to external config and never write AGENTS.md', () => {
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

test('a config with gates keeps them and refuses new ones', () => {
  const at = home();
  placeGates(at, {
    tests: 'x',
  })();
  placeGates(at, {})();
  expect(storedGates(at.configFile)).toEqual({
    tests: 'x',
  });
  expect(() =>
    placeGates(at, {
      tests: 'y',
    }),
  ).toThrow(`${at.configFile} already has gates; change them there`);
});

test('AGENTS.md does not seed gates', () => {
  const at = home();
  writeAgents(at.agentsDir, [
    'tests: make test',
  ]);
  expect(() => placeGates(at, {})).toThrow(noTestsGate);
});

test('gates with no tests are refused', () => {
  expect(() =>
    placeGates(home(), {
      lint: 'x',
    }),
  ).toThrow(noTestsGate);
});
