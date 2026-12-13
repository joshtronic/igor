import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  holdWorker,
  logTo,
  startWorker,
  stopWorker,
  workerFiles,
  workerPid,
} from './background.ts';

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-background-'));
}

function deadPid(): number {
  return Bun.spawnSync([
    'true',
  ]).pid;
}

test('only one worker holds the machine, and a stale pid is taken over', () => {
  const dir = stateDir();
  expect(workerPid(dir)).toBeUndefined();
  writeFileSync(workerFiles(dir).pid, `${deadPid()}\n`);
  expect(workerPid(dir)).toBeUndefined();
  {
    using _held = holdWorker(dir);
    expect(workerPid(dir)).toBe(process.pid);
    expect(() => holdWorker(dir)).toThrow('the worker is already running');
  }
  expect(workerPid(dir)).toBeUndefined();
});

test('starting spawns a worker only when none is up', () => {
  const dir = stateDir();
  const logs: string[] = [];
  function detach(log: string): number {
    logs.push(log);
    return 4_242;
  }
  expect(startWorker(dir, detach)).toEqual({
    isNew: true,
    pid: 4_242,
  });
  writeFileSync(workerFiles(dir).pid, `${process.pid}\n`);
  expect(startWorker(dir, detach)).toEqual({
    isNew: false,
    pid: process.pid,
  });
  expect(logs).toEqual([
    join(dir, 'worker.log'),
  ]);
});

test('stopping signals the worker and its children, once', () => {
  const dir = stateDir();
  const signals: [
    number,
    string,
  ][] = [];
  function kill(pid: number, signal: string): void {
    signals.push([
      pid,
      signal,
    ]);
  }
  writeFileSync(workerFiles(dir).pid, `${process.pid}\n`);
  expect(stopWorker(dir, kill)).toBe(process.pid);
  expect(stopWorker(dir, kill)).toBeUndefined();
  expect(signals).toEqual([
    [
      -process.pid,
      'SIGTERM',
    ],
  ]);
});

test('the log rolls over to worker.log.1 past its limit', () => {
  const { log } = workerFiles(stateDir());
  const out = logTo(log, 10);
  out('[api] one');
  out('[api] two');
  out('[api] three');
  expect(readFileSync(log, 'utf8')).toBe('[api] three\n');
  expect(readFileSync(`${log}.1`, 'utf8')).toBe('[api] two\n');
  expect(statSync(log).size).toBeLessThan(20);
});
