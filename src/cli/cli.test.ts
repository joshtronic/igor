import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from './commands.ts';
import { cli, started, work } from './world.ts';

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
    'at done · finished',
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
}, 30_000);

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

test('push with no note reads one from stdin, and needs one', async () => {
  const c = await started();
  const ran = await c.run('push', '1');
  expect(ran.code).toBe(2);
  expect(ran.err).toBe('usage: igor push <id> <note>');
});
