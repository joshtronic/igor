import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeMode } from '../machine/index.ts';
import { openStore } from '../store/index.ts';
import type { Ctx } from './ctx.ts';
import { refuseOffService, serverFindings } from './server.ts';
import { createCli } from './world.ts';

const refusal =
  'igor: this machine is a server, where the igor service runs the work: '
  + 'systemctl --user status igor shows it, '
  + 'journalctl --user -u igor its log';

test('on a server, work and worker start refuse off the service', async () => {
  const started: string[] = [];
  const cli = createCli(undefined, {
    detach: () => process.pid,
    start: (name) => {
      started.push(name);
      return {
        exited: Promise.resolve(0),
        kill: () => undefined,
        streams: [],
      };
    },
  });
  await cli.run('mode', 'server');
  const work = await cli.run('work');
  expect(work.code).toBe(1);
  expect(work.err).toBe(refusal);
  expect((await cli.run('worker', 'start')).err).toBe(refusal);
  expect(started).toEqual([]);
});

function ctxOf(isService: boolean): Ctx {
  const root = mkdtempSync(join(tmpdir(), 'igor-server-'));
  const configDir = join(root, 'config');
  writeMode(configDir, 'server');
  return {
    args: [],
    env: {
      configDir,
      isService,
      cwd: root,
      stateDir: join(root, 'state'),
    },
    io: {
      err: () => undefined,
      out: () => undefined,
      sleep: () => Promise.resolve(),
      stdin: () => Promise.resolve(''),
    },
    store: openStore(join(root, 'state')),
  };
}

test('the service itself runs the work on a server', () => {
  expect(() => refuseOffService(ctxOf(true))).not.toThrow();
  expect(() => refuseOffService(ctxOf(false))).toThrow();
});

test('doctor checks the service and lingering only on a server', () => {
  const healthy: Record<string, string> = {
    'is-active': 'active\n',
    'is-enabled': 'enabled\n',
    sh: 'Linger=yes\n',
  };
  function run(argv: string[]): {
    code: number;
    out: string;
  } {
    return {
      code: 0,
      out: healthy[argv[0] === 'sh' ? 'sh' : (argv[2] ?? '')] ?? '',
    };
  }
  const personal = join(mkdtempSync(join(tmpdir(), 'igor-mode-')), 'c');
  expect(serverFindings(run, personal)).toEqual([]);
  const server = ctxOf(true).env.configDir;
  expect(serverFindings(run, server).map((found) => found.isOk)).toEqual([
    true,
    true,
    true,
  ]);
  healthy.sh = 'Linger=no\n';
  expect(
    serverFindings(run, server)
      .filter((found) => !found.isOk)
      .map((found) => `${found.name}: ${found.fix}`),
  ).toEqual([
    'this account lingers, so Igor runs while it is logged out: '
      + 'an admin runs: sudo loginctl enable-linger <this account>',
  ]);
});
