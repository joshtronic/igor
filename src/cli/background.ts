import {
  appendFileSync,
  existsSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { holderOf, take } from '../runner/index.ts';

export type Detach = (log: string) => number;

type Kill = (pid: number, signal: 'SIGTERM') => void;

export type WorkerFiles = {
  log: string;
  pid: string;
};

export type Started = {
  isNew: boolean;
  pid: number;
};

export function workerFiles(stateDir: string): WorkerFiles {
  return {
    log: join(stateDir, 'worker.log'),
    pid: join(stateDir, 'worker.pid'),
  };
}

export function workerPid(stateDir: string): number | undefined {
  return holderOf(workerFiles(stateDir).pid);
}

export function holdWorker(stateDir: string): DisposableStack {
  const { pid } = workerFiles(stateDir);
  take(pid, 'the worker is already running');
  const held = new DisposableStack();
  held.defer(() =>
    rmSync(pid, {
      force: true,
    }),
  );
  return held;
}

export function startWorker(stateDir: string, detach: Detach): Started {
  const running = workerPid(stateDir);
  if (running !== undefined) {
    return {
      isNew: false,
      pid: running,
    };
  }
  return {
    isNew: true,
    pid: detach(workerFiles(stateDir).log),
  };
}

export function stopWorker(
  stateDir: string,
  kill: Kill = process.kill,
): number | undefined {
  const pid = workerPid(stateDir);
  if (pid === undefined) {
    return undefined;
  }
  kill(-pid, 'SIGTERM');
  rmSync(workerFiles(stateDir).pid, {
    force: true,
  });
  return pid;
}

export function logTo(file: string, limit = 1_000_000): (line: string) => void {
  return (line) => {
    if (existsSync(file) && statSync(file).size >= limit) {
      renameSync(file, `${file}.1`);
    }
    appendFileSync(file, `${line}\n`);
  };
}
