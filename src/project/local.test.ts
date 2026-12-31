import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  configFile,
  git,
  hook,
  scratchRepo,
  scratchStore,
  withOrigin,
  writeAgents,
} from '../testing/index.ts';
import { initProject, readConfig } from './index.ts';

const scratch = scratchStore();

function local(): {
  configDir: string;
} {
  return {
    configDir: mkdtempSync(join(tmpdir(), 'igor-config-')),
  };
}

const tests = {
  tests: 'true',
};

test('a local project reads its gates from the machine', () => {
  const repo = withOrigin(scratchRepo());
  const where = local();
  writeAgents(repo, [
    'tests: false',
  ]);
  initProject(
    scratch.store(),
    repo,
    {
      lint: 'from the machine',
      tests: 'true',
    },
    'github',
    where,
  );
  const { gates } = readConfig(repo, where.configDir);
  expect(gates.map((gate) => gate.cmd.at(-1))).toEqual([
    'from the machine',
    'true',
  ]);
});

test('init ignores legacy config and writes it externally', () => {
  const repo = withOrigin(scratchRepo());
  const where = local();
  mkdirSync(join(repo, '.igor'));
  writeFileSync(join(repo, '.igor', 'config.json'), '{"forge":"gitlab"}');
  initProject(scratch.store(), repo, tests, 'github', where);
  const external = join(where.configDir, 'projects', basename(repo));
  expect(configFile(repo, where.configDir)).toBe(join(external, 'config.json'));
  expect(readConfig(repo, where.configDir).forge).toBe('github');
  expect(existsSync(join(repo, '.igor', 'config.json'))).toBe(true);
});

function named(name: string): string {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'igor-named-')));
  const repo = join(parent, name);
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'start');
  return withOrigin(repo);
}

test('two repos with the same folder name keep their own rules', () => {
  const where = local();
  const [first, second] = [
    named('api'),
    named('api'),
  ];
  for (const [repo, lint] of [
    [
      first,
      'first',
    ],
    [
      second,
      'second',
    ],
  ] as const) {
    initProject(
      scratch.store(),
      repo,
      {
        lint,
        tests: 'true',
      },
      'github',
      where,
    );
  }
  const lints = [
    first,
    second,
  ].map((repo) =>
    readConfig(repo, where.configDir).gates.map((gate) => gate.cmd.at(-1)),
  );
  expect(lints).toEqual([
    [
      'first',
      'true',
    ],
    [
      'second',
      'true',
    ],
  ]);
  expect(existsSync(join(where.configDir, 'projects', 'api-2'))).toBe(true);
});

test("a local project's merge refusal names the machine's config", () => {
  const repo = withOrigin(scratchRepo());
  const where = local();
  hook(repo, 'commit-msg', 'exit 1');
  expect(() =>
    initProject(scratch.store(), repo, tests, 'github', where),
  ).toThrow(`set "merge" in ${join(where.configDir, 'projects')}`);
});
