import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import { readGates } from './agents.ts';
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

test('new gates go to the config only, never to AGENTS.md', () => {
  const at = home();
  placeGates(at, at.agentsDir, {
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
    'tests: x',
  ]);
  const agents = readFileSync(join(at.agentsDir, 'AGENTS.md'), 'utf8');
  placeGates(at, at.agentsDir, {})();
  expect(readFileSync(join(at.agentsDir, 'AGENTS.md'), 'utf8')).toBe(agents);
  expect(storedGates(at.configFile)).toEqual({
    tests: 'x',
  });
});

test('a config with gates keeps them and refuses new ones', () => {
  const at = home();
  placeGates(at, at.agentsDir, {
    tests: 'x',
  })();
  placeGates(at, at.agentsDir, {})();
  expect(storedGates(at.configFile)).toEqual({
    tests: 'x',
  });
  expect(() =>
    placeGates(at, at.agentsDir, {
      tests: 'y',
    }),
  ).toThrow(`${at.configFile} already has gates; change them there`);
});

test('a project with no gates anywhere gets an empty set', () => {
  const at = home();
  placeGates(at, at.agentsDir, {})();
  expect(storedGates(at.configFile)).toEqual({});
  expect(() => readGates(at.agentsDir)).toThrow('no AGENTS.md');
});

test("a machine home seeds its gates from the repo's AGENTS.md", () => {
  const at = home();
  const repo = mkdtempSync(join(tmpdir(), 'igor-repo-'));
  writeAgents(repo, [
    'tests: make test',
  ]);
  placeGates(at, repo, {}, 'required')();
  expect(storedGates(at.configFile)).toEqual({
    tests: 'make test',
  });
});

test('gates with no tests are refused unless opted out, which is kept', () => {
  const at = home();
  const lint = {
    lint: 'x',
  };
  expect(() => placeGates(at, at.agentsDir, lint, 'required')).toThrow(
    noTestsGate,
  );
  placeGates(at, at.agentsDir, lint, 'none')();
  expect(readFileSync(at.configFile, 'utf8')).toContain('"noTests": true');
});
