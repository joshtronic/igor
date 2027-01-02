import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../install.sh');

const stubs = [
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
  mkdirSync(join(source, 'skills', 'plan'), {
    recursive: true,
  });
  writeFileSync(join(source, 'skills', 'plan', 'SKILL.md'), 'plan');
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
  args: string[] = [],
): Ran {
  const ran = Bun.spawnSync(
    [
      '/bin/bash',
      script,
      ...args,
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
  const data = join(kit.home, '.local/share/igor/releases/v9.9.9');
  expect(readFileSync(join(data, 'skills/plan/SKILL.md'), 'utf8')).toBe('plan');
  expect(igor(kit, 'inbox', 'now')).toBe('igor ran: inbox now\n');
});

test('install ends by checking the machine with igor doctor', () => {
  const ran = install(box());
  expect(ran.out).toEndWith('Checking this machine…\nigor ran: doctor\n');
});

test('a first install runs igor setup; an upgrade does not', () => {
  const kit = box();
  expect(install(kit).out).toContain(
    'igor ran: setup\nChecking this machine…\n',
  );
  expect(install(kit, 'v9.9.10').out).not.toContain('igor ran: setup');
});

test('igor doctor finds the tools the installer just put in its folder', () => {
  const kit = box();
  const ran = install(kit);
  expect(ran.err).toContain(`PATH=${join(kit.home, '.local', 'bin')}:`);
});

test('installing again keeps only the version it replaces', () => {
  const kit = box();
  install(kit, 'v9.9.7');
  install(kit, 'v9.9.8');
  install(kit);
  const data = join(kit.home, '.local', 'share', 'igor', 'releases');
  expect(readdirSync(data).toSorted()).toEqual([
    'v9.9.8',
    'v9.9.9',
  ]);
  expect(
    readFileSync(join(kit.home, '.local', 'bin', 'igor'), 'utf8'),
  ).toContain(join(data, 'v9.9.9', 'src', 'cli', 'main.ts'));
});

test('install names the tools to install first and stops', () => {
  const kit = box([
    'bun',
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

test('install installs pi with npm into ~/.local', () => {
  const kit = box();
  writeFileSync(
    join(kit.bin, 'npm'),
    `#!/bin/sh\necho "$@" > ${kit.home}/npm-args\n`,
    {
      mode: 0o755,
    },
  );
  const ran = install(kit);
  expect(ran.out).toContain('Installing pi…');
  expect(readFileSync(join(kit.home, 'npm-args'), 'utf8')).toBe(
    `install -g --prefix ${kit.home}/.local @earendil-works/pi-coding-agent\n`,
  );
});

function serverBox(system: string): Box {
  const kit = box();
  const calls = join(kit.home, 'systemctl-calls');
  writeFileSync(join(kit.bin, 'uname'), `#!/bin/sh\necho ${system}\n`, {
    mode: 0o755,
  });
  writeFileSync(
    join(kit.bin, 'systemctl'),
    `#!/bin/sh\necho "$@" >> ${calls}\n`,
    {
      mode: 0o755,
    },
  );
  symlinkSync(
    Bun.which('dirname') ?? '/usr/bin/dirname',
    join(kit.bin, 'dirname'),
  );
  return kit;
}

test('a server install runs igor work as a systemd user service', () => {
  const kit = serverBox('Linux');
  const ran = install(kit, 'v9.9.9', {}, [
    '--server',
  ]);
  expect(ran.code).toBe(0);
  expect(ran.out).toContain('igor ran: setup --server\n');
  const unit = readFileSync(
    join(kit.home, '.config', 'systemd', 'user', 'igor.service'),
    'utf8',
  );
  expect(unit).toContain(
    `ExecStart=${join(kit.home, '.local', 'bin')}/igor work\n`,
  );
  expect(unit).toContain('Restart=always\n');
  expect(readFileSync(join(kit.home, 'systemctl-calls'), 'utf8')).toBe(
    '--user daemon-reload\n--user enable igor.service\n'
      + '--user restart igor.service\n',
  );
});

test('a server install refuses a Mac, and other flags', () => {
  const kit = serverBox('Darwin');
  const ran = install(kit, 'v9.9.9', {}, [
    '--server',
  ]);
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('a Mac runs Igor in personal mode');
  expect(existsSync(join(kit.home, '.local', 'bin', 'igor'))).toBe(false);
  expect(
    install(kit, 'v9.9.9', {}, [
      '--serve',
    ]).code,
  ).toBe(2);
});
