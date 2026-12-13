import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { workerFiles } from './background.ts';
import { createCli } from './world.ts';

function said(lines: string[]): AsyncGenerator<string> {
  return (async function* (): AsyncGenerator<string> {
    yield* await Promise.resolve(lines);
  })();
}

test('igor worker says whether it is up, and starts and stops it', async () => {
  const cli = createCli(undefined, {
    detach: () => process.pid,
  });
  const log = join(cli.stateDir, 'worker.log');
  expect((await cli.run('worker')).out).toBe(`worker down; log ${log}`);
  expect((await cli.run('worker', 'start')).out).toBe(
    `worker started (pid ${process.pid}); log ${log}`,
  );
  writeFileSync(workerFiles(cli.stateDir).pid, `${process.pid}\n`);
  expect((await cli.run('worker')).out).toBe(
    `worker up (pid ${process.pid}); log ${log}`,
  );
  expect((await cli.run('worker', 'start')).out).toBe(
    `worker already up (pid ${process.pid})`,
  );
  expect(existsSync(workerFiles(cli.stateDir).pid)).toBe(true);
  expect((await cli.run('worker', 'nope')).err).toBe(
    'usage: igor worker [start | stop]',
  );
});

test('stopping a worker that is down says so', async () => {
  const cli = createCli();
  expect((await cli.run('worker', 'stop')).out).toBe('worker is not running');
  expect((await cli.run('worker', 'start')).err).toBe(
    'igor: this igor cannot start a background worker',
  );
  expect((await cli.run('worker', 'run')).err).toBe(
    'igor: this igor cannot run the worker',
  );
});

test('the worker logs each project by name and holds the pid', async () => {
  const cli = createCli(undefined, {
    start: (name) => ({
      exited: Promise.resolve(0),
      kill: (): undefined => undefined,
      streams: [
        said([
          `#1 build: ${name}`,
        ]),
      ],
    }),
  });
  await cli.run('init', cli.repo, '--forge', 'github', '--gate', 'tests=true');
  await expect(cli.run('worker', 'run')).rejects.toBe('stop');
  const name = basename(cli.repo);
  const { log, pid } = workerFiles(cli.stateDir);
  expect(readFileSync(log, 'utf8').split('\n')).toEqual([
    `worker started (pid ${process.pid})`,
    `[${name}] #1 build: ${name}`,
    `[${name}] worker stopped (exit 0)`,
    '',
  ]);
  expect(existsSync(pid)).toBe(false);
});
