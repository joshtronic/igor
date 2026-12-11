import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import {
  gateChoices,
  originOf,
  packageManagerOf,
  scriptsOf,
} from './detect.ts';

function repoWith(files: Record<string, string>): string {
  const repo = scratchRepo();
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(repo, name), text);
  }
  return repo;
}

function packageJson(fields: Record<string, unknown>): string {
  return JSON.stringify(fields);
}

test('the origin names its host and the forge it runs', () => {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', 'git@gitlab.com:someone/repo.git');
  expect(originOf(repo)).toEqual({
    forge: 'gitlab',
    host: 'gitlab.com',
  });
});

test('an unknown host has no forge, and no origin has no answer', () => {
  const repo = scratchRepo();
  expect(originOf(repo)).toBeUndefined();
  git(repo, 'remote', 'add', 'origin', 'https://git.example.org/me/repo');
  expect(originOf(repo)).toEqual({
    forge: undefined,
    host: 'git.example.org',
  });
});

test('the lockfile names the package manager', () => {
  const named = Object.entries({
    'bun.lock': 'bun',
    'package-lock.json': 'npm',
    'pnpm-lock.yaml': 'pnpm',
    'yarn.lock': 'yarn',
  }).map(([file]) =>
    packageManagerOf(
      repoWith({
        [file]: '',
      }),
    ),
  );
  expect(named).toEqual([
    'bun',
    'npm',
    'pnpm',
    'yarn',
  ]);
});

test('no lockfile, or two, names no package manager', () => {
  expect(packageManagerOf(scratchRepo())).toBeUndefined();
  const both = repoWith({
    'package-lock.json': '{}',
    'yarn.lock': '',
  });
  expect(packageManagerOf(both)).toBeUndefined();
});

test('the packageManager field wins over the lockfiles', () => {
  const repo = repoWith({
    'package-lock.json': '{}',
    'package.json': packageJson({
      packageManager: 'pnpm@9.1.0',
    }),
  });
  expect(packageManagerOf(repo)).toBe('pnpm');
});

test('scripts come from package.json in its order', () => {
  const repo = repoWith({
    'package.json': packageJson({
      scripts: {
        build: 'tsc',
        test: 'jest',
      },
    }),
  });
  expect(scriptsOf(repo)).toEqual([
    'build',
    'test',
  ]);
  expect(scriptsOf(scratchRepo())).toEqual([]);
  expect(() =>
    scriptsOf(
      repoWith({
        'package.json': '{',
      }),
    ),
  ).toThrow('package.json');
});

test('each gate lists the scripts that fit it, the likeliest first', () => {
  const choices = gateChoices(
    [
      'test:unit',
      'lint:css',
      'test',
      'check',
      'typecheck',
      'build',
      'lint',
    ],
    'npm',
  );
  expect({
    lint: choices.lint.map((c) => c.script),
    tests: choices.tests.map((c) => c.script),
    types: choices.types.map((c) => c.script),
  }).toEqual({
    lint: [
      'lint',
      'lint:css',
    ],
    tests: [
      'test',
      'test:unit',
    ],
    types: [
      'typecheck',
      'check',
    ],
  });
});

test('commands are written the package manager’s way', () => {
  const scripts = [
    'lint',
    'test',
  ];
  const npm = gateChoices(scripts, 'npm');
  const bun = gateChoices(scripts, 'bun');
  expect(
    [
      npm.tests[0],
      npm.lint[0],
      bun.tests[0],
    ].map((c) => c?.cmd.join(' ')),
  ).toEqual([
    'npm test',
    'npm run lint',
    'bun run test',
  ]);
});
