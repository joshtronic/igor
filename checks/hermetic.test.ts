import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidence } from './evidence.ts';
import {
  emptyHome,
  hermeticEnv,
  removeHermeticHomes,
  runGate,
} from './hermetic.ts';

const realHome = process.env.HOME;

const made: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-hermetic-'));
  made.push(dir);
  return dir;
}

afterEach(() => {
  process.env.HOME = realHome;
  for (const dir of made.splice(0)) {
    rmSync(dir, {
      force: true,
      recursive: true,
    });
  }
});

function leakyHome(): void {
  const home = temp();
  writeFileSync(
    join(home, '.gitconfig'),
    '[user]\n\temail = leak@example.com\n',
  );
  process.env.HOME = home;
}

function globalEmail(env: Record<string, string | undefined>): string {
  const ran = Bun.spawnSync(
    [
      'git',
      'config',
      '--global',
      'user.email',
    ],
    {
      env,
    },
  );
  return ran.exitCode === 0 ? ran.stdout.toString().trim() : 'none';
}

test('the operator’s git identity leaks into a plain environment', () => {
  leakyHome();
  expect(
    globalEmail({
      ...process.env,
    }),
  ).toBe('leak@example.com');
});

test('the hermetic environment hides it, like a fresh CI runner', () => {
  leakyHome();
  const home = temp();
  const env = hermeticEnv(home);
  expect(globalEmail(env)).toBe('none');
  expect(env.HOME).toBe(home);
  expect(env.XDG_CONFIG_HOME).toBe(join(home, '.config'));
  expect(env.GIT_CONFIG_NOSYSTEM).toBe('1');
  expect(env.PATH).toBe(process.env.PATH);
});

test('no other GIT_ variable reaches the gate', () => {
  process.env.GIT_INDEX_FILE = '.git/index';
  const env = hermeticEnv(temp());
  delete process.env.GIT_INDEX_FILE;
  const gitKeys = Object.keys(env).filter((k) => k.startsWith('GIT_'));
  expect(gitKeys).toEqual([
    'GIT_CONFIG_NOSYSTEM',
  ]);
});

test('runGate runs each step hermetically and stops at a failure', () => {
  leakyHome();
  const dir = temp();
  const seen = join(dir, 'seen');
  const steps = [
    [
      'sh',
      '-c',
      `git config --global user.email >> ${seen} || echo none >> ${seen}`,
    ],
    [
      'sh',
      '-c',
      'exit 4',
    ],
    [
      'sh',
      '-c',
      `echo never >> ${seen}`,
    ],
  ];
  expect(runGate(dir, steps)).toBe(4);
  expect(readFileSync(seen, 'utf8')).toBe('none\n');
});

test('runGate passes when every step passes', () => {
  expect(
    runGate(temp(), [
      [
        'true',
      ],
      [
        'true',
      ],
    ]),
  ).toBe(0);
});

test('the evidence gate cannot see the operator’s git identity', async () => {
  leakyHome();
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  writeFileSync(join(dir, 'notes.txt'), 'hi\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'docs: notes');
  const noIdentity = 'git config --global user.email && exit 1 || exit 0';
  const out = await evidence(dir, base, [
    [
      'sh',
      '-c',
      noIdentity,
    ],
  ]);
  expect(out).toContain(`| \`sh -c ${noIdentity}\` | ✅ |`);
});

test('the empty homes are removed afterwards', () => {
  const home = emptyHome();
  removeHermeticHomes();
  expect(
    Bun.spawnSync([
      'test',
      '-d',
      home,
    ]).exitCode,
  ).toBe(1);
});

test('in the gate’s home, git refuses to guess an identity', () => {
  const env = hermeticEnv(emptyHome());
  const dir = temp();
  Bun.spawnSync(
    [
      'git',
      'init',
      '-q',
      dir,
    ],
    {
      env,
    },
  );
  const commit = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'x',
    ],
    {
      env,
      stderr: 'pipe',
    },
  );
  expect(commit.exitCode).not.toBe(0);
  expect(commit.stderr.toString()).toContain('auto-detection is disabled');
});
