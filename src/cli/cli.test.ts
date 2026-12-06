import { expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeGh, git, scratchRepo, withOrigin } from '../testing/index.ts';
import type { Env } from './commands.ts';
import { runCommand } from './commands.ts';

type Run = {
  code: number;
  err: string;
  out: string;
};

type Cli = {
  loop: (rounds: number) => Promise<string[]>;
  repo: string;
  run: (...argv: string[]) => Promise<Run>;
};

const fake = join(import.meta.dir, 'fixtures', 'fake-claude.ts');

async function looped(env: Env, rounds: number): Promise<string[]> {
  const out: string[] = [];
  let slept = 0;
  const ran = runCommand(
    [
      'work',
    ],
    env,
    {
      err: (line) => out.push(line),
      out: (line) => out.push(line),
      sleep: () => {
        slept += 1;
        return slept < rounds ? Promise.resolve() : Promise.reject('stop');
      },
      stdin: () => Promise.resolve(''),
    },
  );
  await expect(ran).rejects.toBe('stop');
  return out;
}

function cli(bin = fake): Cli {
  const root = mkdtempSync(join(tmpdir(), 'igor-cli-'));
  const configDir = join(root, 'config');
  mkdirSync(configDir);
  writeFileSync(join(configDir, 'claude-token'), 'tok\n');
  chmodSync(join(configDir, 'claude-token'), 0o600);
  const repo = withOrigin(scratchRepo());
  const env = {
    configDir,
    claudeBin: bin,
    cwd: repo,
    ghBin: fakeGh().bin,
    stateDir: join(root, 'state'),
  };
  return {
    repo,
    loop: (rounds) => looped(env, rounds),
    run: async (...argv): Promise<Run> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCommand(argv, env, {
        err: (line) => err.push(line),
        out: (line) => out.push(line),
        sleep: () => Promise.resolve(),
        stdin: () => Promise.resolve(''),
      });
      return {
        code,
        err: err.join('\n'),
        out: out.join('\n'),
      };
    },
  };
}

async function started(): Promise<Cli> {
  const c = cli();
  expect(
    (await c.run('init', c.repo, '--forge', 'github', '--gate', 'tests=true'))
      .code,
  ).toBe(0);
  git(c.repo, 'checkout', '-q', '-b', 'operator');
  expect((await c.run('idea', 'Add a dark mode')).out).toBe(
    '#1 Add a dark mode',
  );
  return c;
}

async function work(c: Cli, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    expect((await c.run('work', '--once')).code).toBe(0);
  }
}

test('an idea is shaped and waits in the inbox at approve', async () => {
  const c = await started();
  await work(c, 1);
  expect((await c.run('inbox')).out).toContain('#1');
  expect((await c.run('inbox')).out).toContain('approve');
});

test('an item goes from idea to ship, with a pushback on the way', async () => {
  const c = await started();
  await work(c, 1);
  expect((await c.run('approve', '1')).code).toBe(0);
  await work(c, 4);
  expect((await c.run('show', '1')).out).toContain('at review');
  expect((await c.run('show', '1')).out).toContain(
    'https://github.com/someone/repo/pull/1',
  );
  expect((await c.run('push', '1', 'too big')).out).toBe(
    '#1 pushed back to build',
  );
  await work(c, 1);
  expect((await c.run('show', '1')).out).not.toContain('open pushback');
  await work(c, 3);
  expect((await c.run('approve', '1')).code).toBe(0);
  await work(c, 1);
  const shown = (await c.run('show', '1')).out;
  for (const word of [
    'f00dfeed00000000000000000000000000000000',
    'shape',
    'approve',
    'build',
    'gates',
    'proof',
    'pr',
    'review',
    'ship',
    'spec',
    'pushback',
  ]) {
    expect(shown).toContain(word);
  }
});

test('approve on an item that is not waiting on you is refused', async () => {
  const c = await started();
  const ran = await c.run('approve', '1');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: item #1 at shape is not waiting on you');
});

test('an unknown item is refused, saying so', async () => {
  const c = await started();
  const ran = await c.run('show', '99');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: no item #99');
});

test('a failed gate says why in show', async () => {
  const c = cli();
  await c.run('init', c.repo, '--forge', 'github', '--gate', 'tests=false');
  await c.run('idea', 'Add a dark mode');
  await work(c, 1);
  await c.run('approve', '1');
  await work(c, 2);
  expect((await c.run('show', '1')).out).toContain(
    'gates failed: tests (exit 1)',
  );
});

test('retry un-sticks an item, recording why', async () => {
  const c = await started();
  expect((await c.run('retry', '1', 'flaky')).err).toBe(
    'igor: item #1 is not stuck',
  );
});

test('an idea outside a registered repo is refused', async () => {
  const c = cli();
  const ran = await c.run('idea', 'x');
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('igor init');
});

test('a bad command or missing argument is a usage error', async () => {
  const c = cli();
  expect((await c.run('frobnicate')).code).toBe(2);
  expect((await c.run('approve')).code).toBe(2);
  expect((await c.run('init', '--gate', 'nocommand')).code).toBe(2);
  expect((await c.run('init', '--forge', 'svn')).code).toBe(2);
});

test('work with nothing to do says so', async () => {
  const c = cli();
  expect((await c.run('work', '--once')).out).toBe('nothing to do');
});

test('work says what waits on you, and only when it changes', async () => {
  const c = await started();
  await work(c, 1);
  expect(await c.loop(3)).toEqual([
    'waiting on you: #1 at approve',
  ]);
});

test('the igor binary exits 1 with one line when refused', () => {
  const root = mkdtempSync(join(tmpdir(), 'igor-bin-'));
  const ran = Bun.spawnSync(
    [
      'bun',
      join(import.meta.dir, 'main.ts'),
      'show',
      '7',
    ],
    {
      env: {
        ...process.env,
        IGOR_CONFIG_DIR: join(root, 'config'),
        IGOR_STATE_DIR: join(root, 'state'),
      },
    },
  );
  expect(ran.exitCode).toBe(1);
  expect(ran.stderr.toString()).toBe('igor: no item #7\n');
});

test('an idea needs text', async () => {
  const c = await started();
  expect((await c.run('idea')).code).toBe(2);
});

test('a stuck item shows why, in the inbox and in show', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-crash-'));
  const crash = join(dir, 'claude');
  writeFileSync(crash, '#!/bin/sh\necho boom >&2\nexit 1\n');
  chmodSync(crash, 0o755);
  const c = cli(crash);
  await c.run('init', c.repo, '--forge', 'github', '--gate', 'tests=true');
  await c.run('idea', 'Add a dark mode');
  await work(c, 1);
  expect((await c.run('inbox', '-p', 'nothing-here')).out).toBe(
    'nothing needs you',
  );
  const name = c.repo.split('/').at(-1) ?? '';
  expect((await c.run('inbox', '-p', name)).out).toContain('(stuck: shape');
  expect((await c.run('show', '1')).out).toContain('stuck: shape run failed');
  expect((await c.run('work', '--once')).out).toBe(
    'waiting on you: #1 stuck at shape',
  );
});

test('show lists the open pushbacks', async () => {
  const c = await started();
  await work(c, 1);
  await c.run('push', '1', 'split it');
  expect((await c.run('show', '1')).out).toContain(
    'open pushback #1 at approve: split it',
  );
});

test('work without a token says where to put one', async () => {
  const c = cli();
  await c.run('init', c.repo, '--forge', 'github', '--gate', 'tests=true');
  const root = mkdtempSync(join(tmpdir(), 'igor-notoken-'));
  const ran = await runCommand(
    [
      'work',
      '--once',
    ],
    {
      configDir: root,
      cwd: c.repo,
      stateDir: join(root, 'state'),
    },
    {
      err: (line) =>
        expect(line).toContain(
          'claude-token; save one from claude setup-token',
        ),
      out: () => undefined,
      sleep: () => Promise.resolve(),
      stdin: () => Promise.resolve(''),
    },
  );
  expect(ran).toBe(1);
});
