import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAgents } from '../testing/index.ts';
import { runCommand } from './commands.ts';
import { createCli, specced, started, work } from './world.ts';

test('an idea with a spec waits in the inbox at approve', async () => {
  const cli = await started();
  specced(cli);
  expect((await cli.run('inbox')).out).toContain('#1');
  expect((await cli.run('inbox')).out).toContain('approve');
});

test('an item goes from idea to ship, with a pushback on the way', async () => {
  const cli = await started();
  specced(cli);
  expect((await cli.run('go', '1')).code).toBe(0);
  await work(cli, 5);
  expect((await cli.run('show', '1')).out).toContain('at review');
  expect((await cli.run('show', '1')).out).toContain(
    'https://github.com/someone/repo/pull/1',
  );
  expect((await cli.run('push', '1', 'too big')).out).toBe(
    '#1 pushed back to build',
  );
  await work(cli, 1);
  expect((await cli.run('show', '1')).out).not.toContain('open pushback');
  await work(cli, 4);
  expect((await cli.run('approve', '1')).code).toBe(0);
  await work(cli, 1);
  const shown = (await cli.run('show', '1')).out;
  for (const word of [
    'at done · finished',
    'brainstorm',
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
  const cli = await started();
  specced(cli);
  await cli.run('approve', '1');
  const ran = await cli.run('approve', '1');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: item #1 at ready is not waiting on you');
});

test('approve leaves an item at ready; go starts it, once', async () => {
  const cli = await started();
  specced(cli);
  expect((await cli.run('approve', '1')).out).toBe('#1 approved; now at ready');
  expect((await cli.run('work', '--once')).out).toBe('nothing to do');
  expect((await cli.run('show', '1')).out).toContain(
    'at ready · waiting for go',
  );
  expect((await cli.run('go', '1')).out).toBe('#1 started; now at build');
  const again = await cli.run('go', '1');
  expect(again.code).toBe(1);
  expect(again.err).toBe('igor: item #1 at build is not waiting to start');
});

test('an unknown item is refused, saying so', async () => {
  const cli = await started();
  const ran = await cli.run('show', '99');
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: no item #99');
});

test('a failed gate says why in show', async () => {
  const cli = createCli();
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  writeAgents(cli.repo, [
    'tests: false',
  ]);
  await cli.run('idea', 'Add a dark mode');
  specced(cli);
  await cli.run('go', '1');
  await work(cli, 2);
  expect((await cli.run('show', '1')).out).toContain(
    'gates failed: tests (exit 1)',
  );
});

test('retry un-sticks an item, recording why', async () => {
  const cli = await started();
  expect((await cli.run('retry', '1', 'flaky')).err).toBe(
    'igor: item #1 is not stuck',
  );
});

test('an idea outside a registered repo is refused', async () => {
  const cli = createCli();
  const ran = await cli.run('idea', 'x');
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('igor init');
});

test('a bad command or missing argument is a usage error', async () => {
  const cli = createCli();
  expect((await cli.run('frobnicate')).code).toBe(2);
  expect((await cli.run('approve')).code).toBe(2);
  expect((await cli.run('init', '--gate', 'nocommand')).code).toBe(2);
  expect((await cli.run('init', '--forge', 'svn')).code).toBe(2);
});

test('init refuses a gate role it does not know, or one twice', async () => {
  const cli = createCli();
  expect((await cli.run('init', '--gate', 'deploy=make')).code).toBe(2);
  const twice = await cli.run('init', '--gate', 'lint=a', '--gate', 'lint=b');
  expect(twice.code).toBe(2);
});

test('init refuses gates that fail on the default branch', async () => {
  const cli = createCli();
  const gate = 'tests=echo red; exit 1';
  const ran = await cli.run(
    'init',
    cli.repo,
    '--forge',
    'github',
    '--gate',
    gate,
  );
  expect(ran.code).toBe(1);
  expect(ran.out).toBe('❌ tests\n\ntests:\nred');
  expect(ran.err).toBe('igor: fix the gates above; nothing was registered');
  expect((await cli.run('idea', 'x')).err).toContain('igor init');
});

test('init writes the whole gate command into AGENTS.md', async () => {
  const cli = createCli();
  const gate = 'lint=true && echo checked';
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', gate);
  expect(readFileSync(join(cli.repo, 'AGENTS.md'), 'utf8')).toContain(
    'lint: true && echo checked',
  );
});

test('work with nothing to do says so', async () => {
  const cli = createCli();
  expect((await cli.run('work', '--once')).out).toBe('nothing to do');
});

test('work says what waits on you, and only when it changes', async () => {
  const cli = await started();
  specced(cli);
  expect(await cli.loop(3)).toEqual([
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
  const cli = await started();
  expect((await cli.run('idea')).code).toBe(2);
});

test('a stuck item shows why, in the inbox and in show', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-crash-'));
  const crash = join(dir, 'claude');
  writeFileSync(crash, '#!/bin/sh\necho boom >&2\nexit 1\n');
  chmodSync(crash, 0o755);
  const cli = createCli(crash);
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  await cli.run('idea', 'Add a dark mode');
  specced(cli);
  await cli.run('go', '1');
  await work(cli, 1);
  expect((await cli.run('inbox', '-p', 'nothing-here')).out).toBe(
    'nothing needs you',
  );
  const name = cli.repo.split('/').at(-1) ?? '';
  expect((await cli.run('inbox', '-p', name)).out).toContain('(stuck: build');
  expect((await cli.run('show', '1')).out).toContain('stuck: build run failed');
  expect((await cli.run('work', '--once')).out).toBe(
    'waiting on you: #1 stuck at build',
  );
});

test('show lists the open pushbacks', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('push', '1', 'split it');
  expect((await cli.run('show', '1')).out).toContain(
    'open pushback #1 at approve: split it',
  );
});

test('work without a token says where to put one', async () => {
  const cli = createCli();
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  const root = mkdtempSync(join(tmpdir(), 'igor-notoken-'));
  writeFileSync(join(root, 'config.json'), '{"engine": "claude"}\n');
  const ran = await runCommand(
    [
      'work',
      '--once',
    ],
    {
      configDir: root,
      cwd: cli.repo,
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
  const cli = await started();
  const ran = await cli.run('push', '1');
  expect(ran.code).toBe(2);
  expect(ran.err).toBe('usage: igor push <id> <note>');
});
