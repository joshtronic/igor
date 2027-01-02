import { realpathSync } from 'node:fs';

export type Fence = {
  bridge: string;
  cwd: string;
  node: string;
  port: number;
  socket: string;
  temp: string;
  also?: string[];
};

export function quoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

function proxyEnv(port: number): string {
  const url = `http://127.0.0.1:${port}`;
  return [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'http_proxy',
    'https_proxy',
  ]
    .map((name) => `${name}=${url}`)
    .join(' ');
}

function commandEnv(fence: Fence): string[] {
  const path = (process.env.PATH ?? '/usr/bin:/bin')
    .split(':')
    .filter((entry) => entry.startsWith('/'))
    .join(':');
  return [
    '/usr/bin/env -i',
    `PATH=${quoted(path)}`,
    `HOME=${quoted(fence.temp)}`,
    `TMPDIR=${quoted(fence.temp)}`,
    'GIT_TERMINAL_PROMPT=0',
    'LANG=C',
    proxyEnv(fence.port),
  ];
}

export function seatbeltProfile(fence: Fence): string {
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write*',
    `  (subpath ${JSON.stringify(fence.cwd)})`,
    `  (subpath ${JSON.stringify(fence.temp)})`,
    ...(fence.also ?? []).map((dir) => `  (subpath ${JSON.stringify(dir)})`),
    '  (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))',
    '(deny network*)',
    '(allow network-bind network-inbound (local ip "localhost:*"))',
    '(allow network-outbound (remote ip "localhost:*"))',
    '(allow network-outbound (remote unix-socket))',
  ].join('\n');
}

export function seatbeltCommand(fence: Fence, command: string): string {
  return [
    ...commandEnv(fence),
    'sandbox-exec',
    '-p',
    quoted(seatbeltProfile(fence)),
    '/bin/bash',
    '-c',
    quoted(command),
  ].join(' ');
}

const needsBwrap =
  "igor: pi's sandbox needs bubblewrap; install it with apt install bubblewrap";

export function bwrapCommand(fence: Fence, command: string): string {
  const inside = [
    `${quoted(fence.node)} ${quoted(fence.bridge)} ${fence.port}`,
    `${quoted(fence.socket)} & bridge=$!;`,
    'up=; for try in $(seq 100); do',
    `(exec 3<>/dev/tcp/127.0.0.1/${fence.port}) 2>/dev/null`,
    '&& { up=1; break; }; sleep 0.05; done;',
    `[ -n "$up" ] || { echo 'igor: the sandbox network did not start' >&2;`,
    'exit 1; };',
    `/bin/bash -c ${quoted(command)}; code=$?;`,
    'kill $bridge; exit $code',
  ].join(' ');
  return [
    'command -v bwrap >/dev/null ||',
    `{ echo ${quoted(needsBwrap)} >&2; exit 127; };`,
    ...commandEnv(fence),
    'bwrap',
    '--ro-bind / /',
    '--dev /dev',
    '--proc /proc',
    `--bind ${quoted(fence.cwd)} ${quoted(fence.cwd)}`,
    `--bind ${quoted(fence.temp)} ${quoted(fence.temp)}`,
    ...(fence.also ?? []).map((dir) => `--bind ${quoted(dir)} ${quoted(dir)}`),
    '--unshare-net',
    '--die-with-parent',
    '/bin/bash -c',
    quoted(inside),
  ].join(' ');
}

export function fencedCommand(
  platform: string,
  fence: Fence,
  command: string,
): string {
  const real = {
    ...fence,
    also: (fence.also ?? []).map((dir) => realpathSync(dir)),
    cwd: realpathSync(fence.cwd),
    temp: realpathSync(fence.temp),
  };
  return platform === 'darwin'
    ? seatbeltCommand(real, command)
    : bwrapCommand(real, command);
}
