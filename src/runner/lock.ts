import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';

function codeOf(e: unknown): unknown {
  return e instanceof Error && 'code' in e ? e.code : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return codeOf(e) === 'EPERM';
  }
}

export type Locked = {
  id: number;
  name: string;
};

function lockOf(stateDir: string, projectId: number): string {
  return join(stateDir, 'locks', `${projectId}.lock`);
}

function take(file: string, name: string): void {
  try {
    writeFileSync(file, `${process.pid}\n`, {
      flag: 'wx',
    });
  } catch (e) {
    if (codeOf(e) !== 'EEXIST') {
      throw e;
    }
    const holder = Number(readFileSync(file, 'utf8').trim());
    if (isAlive(holder)) {
      throw new IgorError('runner', `a worker is already running for ${name}`);
    }
    writeFileSync(file, `${process.pid}\n`);
  }
}

export function isWorkerUp(stateDir: string, projectId: number): boolean {
  const file = lockOf(stateDir, projectId);
  return existsSync(file) && isAlive(Number(readFileSync(file, 'utf8').trim()));
}

export async function withLock<T>(
  stateDir: string,
  projects: Locked[],
  fn: () => Promise<T>,
): Promise<T> {
  mkdirSync(join(stateDir, 'locks'), {
    recursive: true,
  });
  using release = new DisposableStack();
  for (const p of projects) {
    const file = lockOf(stateDir, p.id);
    take(file, p.name);
    release.defer(() =>
      rmSync(file, {
        force: true,
      }),
    );
  }
  return await fn();
}
