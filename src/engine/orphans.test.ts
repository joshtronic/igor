import { afterEach, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { bin, request, token } from './bench.ts';
import { claudeEngine } from './claude.ts';
import { killGroup, killRuns, leave } from './runs.ts';

const spawned: number[] = [];

function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
}

afterEach(() => {
  for (const pid of spawned.splice(0).filter((p) => !isGone(p))) {
    process.kill(pid, 'SIGKILL');
  }
});

async function pidsIn(file: string): Promise<number[]> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const pids = existsSync(file)
      ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number)
      : [];
    if (pids.length === 2) {
      spawned.push(...pids);
      return pids;
    }
    await Bun.sleep(20);
  }
  throw new IgorError('engine', `no pids in ${file}`);
}

async function didAllEnd(pids: number[]): Promise<boolean> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && !pids.every(isGone)) {
    await Bun.sleep(20);
  }
  return pids.every(isGone);
}

function lingers(pidFile: string): string {
  return bin(
    [
      'sleep 60 &',
      `echo $! > '${pidFile}'`,
      `echo $$ >> '${pidFile}'`,
      'wait',
    ].join('\n'),
  );
}

function pidFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'igor-pids-')), 'pids');
}

test('killing the runs ends each claude and what it started', async () => {
  const file = pidFile();
  const run = claudeEngine({
    claudeBin: lingers(file),
    permissions: 'auto',
    tokenFile: token(),
  }).run(request());
  const pids = await pidsIn(file);
  killRuns();
  expect((await run).result).toBe('crash');
  expect(await didAllEnd(pids)).toBe(true);
});

test('killing a run that already ended is quiet', async () => {
  const child = Bun.spawn(
    [
      'true',
    ],
    {
      detached: true,
    },
  );
  await child.exited;
  expect(() => killGroup(child.pid)).not.toThrow();
});

test('a kill that fails for another reason is not hidden', () => {
  const kill = spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new IgorError('engine', 'not allowed'), {
      code: 'EPERM',
    });
  });
  expect(() => killGroup(4_242)).toThrow('not allowed');
  kill.mockRestore();
});

test('a signal leaves with the shell code for it', () => {
  const exit = spyOn(process, 'exit').mockImplementation((code): never => {
    throw new IgorError('engine', `exit ${code}`);
  });
  expect(() => leave('SIGINT')).toThrow('exit 130');
  expect(() => leave('SIGTERM')).toThrow('exit 143');
  exit.mockRestore();
});

function workerScript(): string {
  const script = join(mkdtempSync(join(tmpdir(), 'igor-worker-')), 'w.ts');
  const here = import.meta.dir;
  const lines = [
    `import { request } from '${join(here, 'bench.ts')}';`,
    `import { claudeEngine } from '${join(here, 'claude.ts')}';`,
    'const [claudeBin, tokenFile] = process.argv.slice(2);',
    "const permissions = 'auto';",
    'const engine = claudeEngine({ claudeBin, permissions, tokenFile });',
    'engine.run(request({ timeoutMs: 60_000 }));',
    "process.stdin.on('end', () => process.exit(0));",
    'process.stdin.resume();',
  ];
  writeFileSync(script, `${lines.join('\n')}\n`);
  return script;
}

const endings = [
  [
    'exit',
    0,
  ],
  [
    'SIGINT',
    130,
  ],
  [
    'SIGTERM',
    143,
  ],
] as const;

test.each(endings)('a worker ended by %s leaves no run', async (how, code) => {
  const file = pidFile();
  const worker = Bun.spawn(
    [
      process.execPath,
      workerScript(),
      lingers(file),
      token(),
    ],
    {
      stdin: 'pipe',
    },
  );
  spawned.push(worker.pid);
  const pids = await pidsIn(file);
  if (how === 'exit') {
    worker.stdin.end();
  } else {
    worker.kill(how);
  }
  expect(await worker.exited).toBe(code);
  expect(await didAllEnd(pids)).toBe(true);
});
