import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../install.sh');

const stubs = [
  'claude',
  'gh',
  'git',
  'tmux',
];

type Box = {
  archive: string;
  bin: string;
  home: string;
};

function box(
  tools = [
    'bun',
    'claude',
    'curl',
    'gh',
    'git',
    'mkdir',
    'mktemp',
    'cp',
    'rm',
    'chmod',
    'tar',
    'tmux',
    'gzip',
    'sed',
    'cat',
  ],
): Box {
  const root = mkdtempSync(join(tmpdir(), 'igor-install-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const tool of tools) {
    const real = Bun.which(tool);
    if (stubs.includes(tool) || real === null) {
      writeFileSync(join(bin, tool), '#!/bin/sh\n', {
        mode: 0o755,
      });
    } else {
      symlinkSync(real, join(bin, tool));
    }
  }
  const source = join(root, 'source', 'igor-9.9.9');
  mkdirSync(join(source, 'src', 'cli'), {
    recursive: true,
  });
  writeFileSync(
    join(source, 'src', 'cli', 'main.ts'),
    'console.log("igor ran: " + process.argv.slice(2).join(" "));\n'
      + 'console.error("PATH=" + process.env.PATH);\n',
  );
  writeFileSync(join(source, 'package.json'), '{}\n');
  writeFileSync(join(source, 'tsconfig.json'), '{}\n');
  const archive = join(root, 'igor.tar.gz');
  Bun.spawnSync([
    'tar',
    'czf',
    archive,
    '-C',
    join(root, 'source'),
    'igor-9.9.9',
  ]);
  const home = join(root, 'home');
  mkdirSync(home);
  return {
    archive,
    bin,
    home,
  };
}

type Ran = {
  code: number;
  err: string;
  out: string;
};

function install(
  kit: Box,
  version = 'v9.9.9',
  extra: Record<string, string> = {},
): Ran {
  const ran = Bun.spawnSync(
    [
      '/bin/bash',
      script,
    ],
    {
      env: {
        HOME: kit.home,
        IGOR_ARCHIVE: `file://${kit.archive}`,
        IGOR_VERSION: version,
        PATH: kit.bin,
        ...extra,
      },
    },
  );
  return {
    code: ran.exitCode,
    err: ran.stderr.toString(),
    out: ran.stdout.toString(),
  };
}

function igor(kit: Box, ...args: string[]): string {
  return Bun.spawnSync(
    [
      join(kit.home, '.local', 'bin', 'igor'),
      ...args,
    ],
    {
      env: {
        PATH: kit.bin,
      },
    },
  ).stdout.toString();
}

test('install puts an igor command on the PATH that runs the release', () => {
  const kit = box();
  const ran = install(kit);
  expect(ran.out).toContain('Installed Igor v9.9.9');
  expect(igor(kit, 'inbox', 'now')).toBe('igor ran: inbox now\n');
});

test('install ends by checking the machine with igor doctor', () => {
  const ran = install(box());
  expect(ran.out).toEndWith('Checking this machine…\nigor ran: doctor\n');
});

test('igor doctor finds the tools the installer just put in its folder', () => {
  const kit = box();
  const ran = install(kit);
  expect(ran.err).toContain(`PATH=${join(kit.home, '.local', 'bin')}:`);
});

test('installing again replaces the version before it', () => {
  const kit = box();
  install(kit, 'v9.9.8');
  install(kit);
  const data = join(kit.home, '.local', 'share', 'igor', 'releases');
  expect(existsSync(join(data, 'v9.9.8'))).toBe(false);
  expect(
    readFileSync(join(kit.home, '.local', 'bin', 'igor'), 'utf8'),
  ).toContain(join(data, 'v9.9.9', 'src', 'cli', 'main.ts'));
});

test('install names the tools to install first and stops', () => {
  const kit = box([
    'bun',
    'claude',
    'curl',
    'git',
    'tar',
  ]);
  const ran = install(kit);
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('install these first: gh tmux');
  expect(existsSync(join(kit.home, '.local', 'bin', 'igor'))).toBe(false);
});

test('install says to add its folder when the PATH lacks it', () => {
  const ran = install(box());
  expect(ran.out).toContain('Add ');
  expect(ran.out).toContain('/.local/bin to your PATH');
});

test('IGOR_ENGINE=pi sets the engine and never installs Claude Code', () => {
  const kit = box([
    'bun',
    'curl',
    'gh',
    'git',
    'mkdir',
    'mktemp',
    'cp',
    'rm',
    'chmod',
    'tar',
    'tmux',
    'gzip',
    'sed',
    'cat',
  ]);
  const ran = install(kit, 'v9.9.9', {
    IGOR_ENGINE: 'pi',
  });
  expect(ran.out).toContain('igor ran: engine pi');
  expect(ran.out).not.toContain('Installing Claude Code');
  expect(ran.out).toContain('igor ran: doctor');
});

test('IGOR_ENGINE=pi installs pi with npm into ~/.local', () => {
  const kit = box();
  writeFileSync(
    join(kit.bin, 'npm'),
    `#!/bin/sh\necho "$@" > ${kit.home}/npm-args\n`,
    {
      mode: 0o755,
    },
  );
  const ran = install(kit, 'v9.9.9', {
    IGOR_ENGINE: 'pi',
  });
  expect(ran.out).toContain('Installing pi…');
  expect(readFileSync(join(kit.home, 'npm-args'), 'utf8')).toBe(
    `install -g --prefix ${kit.home}/.local @earendil-works/pi-coding-agent\n`,
  );
});
