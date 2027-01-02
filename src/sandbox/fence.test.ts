import { afterEach, expect, test } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Fence } from './fence.ts';
import { fencedCommand, quoted, seatbeltProfile } from './fence.ts';
import type { HostProxy } from './proxy.ts';
import { startProxy } from './proxy.ts';

const proxies: HostProxy[] = [];

afterEach(async () => {
  for (const proxy of proxies.splice(0)) {
    await proxy.close();
  }
});

function folder(name: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), `igor-${name}-`)));
}

async function fenceFor(allowHosts: string[]): Promise<Fence> {
  const temp = folder('temp');
  const socket = join(temp, 'proxy.sock');
  const proxy = await startProxy(allowHosts, socket);
  proxies.push(proxy);
  return {
    socket,
    temp,
    bridge: join(import.meta.dir, 'bridge.ts'),
    cwd: folder('work'),
    node: process.execPath,
    port: proxy.port,
  };
}

async function ran(command: string, cwd: string): Promise<string> {
  const child = Bun.spawn(
    [
      '/bin/bash',
      '-c',
      command,
    ],
    {
      cwd,
      stderr: 'pipe',
      stdout: 'pipe',
    },
  );
  const out = await new Response(child.stdout).text();
  const err = await new Response(child.stderr).text();
  return `${out}${err}exit ${await child.exited}`;
}

test('quoted survives single quotes in the command', async () => {
  const text = `it's "fine" $HOME`;
  expect(await ran(`printf %s ${quoted(text)}`, tmpdir())).toBe(
    `${text}exit 0`,
  );
});

test('the macOS profile writes only the worktree and temp', () => {
  const profile = seatbeltProfile({
    bridge: '',
    cwd: '/w',
    node: '',
    port: 1,
    socket: '',
    temp: '/t',
  });
  expect(profile).toContain('(deny file-write*)');
  expect(profile).toContain('(subpath "/w")');
  expect(profile).toContain('(subpath "/t")');
  expect(profile).toContain('(deny network*)');
});

test('the macOS command runs the profile under sandbox-exec', async () => {
  const fence = await fenceFor([]);
  const command = fencedCommand('darwin', fence, 'true');
  expect(command).toContain('sandbox-exec -p');
  expect(command).toContain(`(subpath "${fence.cwd}")`);
  expect(command).toContain(`HTTPS_PROXY=http://127.0.0.1:${fence.port}`);
  expect(command).toEndWith("/bin/bash -c 'true'");
});

test('the Linux command binds only the worktree and temp', async () => {
  const fence = await fenceFor([]);
  const command = fencedCommand('linux', fence, 'true');
  expect(command).toContain('bwrap --ro-bind / /');
  expect(command).toContain(`--bind '${fence.cwd}' '${fence.cwd}'`);
  expect(command).toContain('--unshare-net');
  expect(command).toContain(`HTTPS_PROXY=http://127.0.0.1:${fence.port}`);
});

test('the bridge carries a local port to the proxy socket', async () => {
  const fence = await fenceFor([]);
  const port = fence.port + 1;
  const bridge = Bun.spawn([
    process.execPath,
    fence.bridge,
    String(port),
    fence.socket,
  ]);
  await listening(port);
  const status = await ran(
    [
      'curl -s',
      `-o /dev/null -w '%{http_code}' -x http://127.0.0.1:${port}`,
      'http://denied.test/',
    ].join(' '),
    fence.cwd,
  );
  bridge.kill();
  expect(status).toBe('403exit 0');
});

async function listening(port: number): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const isUp = await new Promise<boolean>((done) => {
      const probe = connect(port, '127.0.0.1', () => {
        probe.destroy();
        done(true);
      });
      probe.on('error', () => done(false));
    });
    if (isUp) {
      return;
    }
    await Bun.sleep(20);
  }
}

const fenced = process.platform === 'darwin' || Bun.which('bwrap') !== null;

test.skipIf(!fenced)('a fenced command writes the worktree only', async () => {
  const fence = await fenceFor([]);
  const outside = join(folder('outside'), 'out.txt');
  const command = `echo in > in.txt; echo out > '${outside}'; exit 3`;
  const said = await ran(
    fencedCommand(process.platform, fence, command),
    fence.cwd,
  );
  expect(readFileSync(join(fence.cwd, 'in.txt'), 'utf8')).toBe('in\n');
  expect(existsSync(outside)).toBe(false);
  expect(said).toEndWith('exit 3');
});

test.skipIf(!fenced)(
  'a fenced command reaches the net only by proxy',
  async () => {
    const fence = await fenceFor([]);
    const command = [
      "curl -s -o /dev/null -w '%{http_code} ' http://denied.test/",
      "curl -s --noproxy '*' -m 5 -o /dev/null -w '%{http_code}' "
        + 'http://1.1.1.1/',
    ].join('; ');
    const said = await ran(
      fencedCommand(process.platform, fence, command),
      fence.cwd,
    );
    expect(said).toStartWith('403 000');
  },
);

test.skipIf(Bun.which('bwrap') !== null)(
  'a Linux machine without bubblewrap is told to install it',
  async () => {
    const fence = await fenceFor([]);
    const said = await ran(fencedCommand('linux', fence, 'true'), fence.cwd);
    expect(said).toStartWith("igor: pi's sandbox needs bubblewrap;");
    expect(said).toEndWith('apt install bubblewrap\nexit 127');
  },
);

test('the fence also lets the run write its other worktrees', async () => {
  const fence = {
    ...(await fenceFor([])),
    also: [
      folder('other'),
    ],
  };
  const [other] = fence.also;
  expect(seatbeltProfile(fence)).toContain(`(subpath "${other}")`);
  expect(fencedCommand('linux', fence, 'true')).toContain(
    `--bind '${other}' '${other}'`,
  );
});

test('both platforms start commands with a minimal environment', async () => {
  const fence = await fenceFor([]);
  for (const platform of [
    'darwin',
    'linux',
  ]) {
    const command = fencedCommand(platform, fence, 'true');
    expect(command).toContain('/usr/bin/env -i ');
    expect(command).toContain(`HOME=${quoted(fence.temp)}`);
    expect(command).toContain('GIT_TERMINAL_PROMPT=0');
  }
});

test.skipIf(!fenced)('fenced children lose ambient credentials', async () => {
  const fence = await fenceFor([]);
  const startup = join(fence.cwd, 'startup');
  writeFileSync(startup, 'echo inherited; exit 13');
  const probe = [
    'test "$HOME" = "$TMPDIR" || exit 10',
    'test -z "$SSH_AUTH_SOCK$GH_TOKEN$OPENAI_API_KEY" || exit 11',
    'test -z "$BASH_ENV$GIT_CONFIG_GLOBAL" || exit 12',
    'command -v git >/dev/null || exit 14',
    '/bin/bash -c \'test -z "$GH_TOKEN"\'',
  ].join('; ');
  const prefix = [
    'export GH_TOKEN=fake OPENAI_API_KEY=fake SSH_AUTH_SOCK=fake',
    `export BASH_ENV=${quoted(startup)} GIT_CONFIG_GLOBAL=fake`,
  ].join('; ');
  const command = fencedCommand(process.platform, fence, probe);
  expect(await ran(`${prefix}; ${command}`, fence.cwd)).toBe('exit 0');
});
