import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function take(file: string): void {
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
      throw new IgorError('runner', 'igor work is already running');
    }
    writeFileSync(file, `${process.pid}\n`);
  }
}

export function isWorkerUp(stateDir: string): boolean {
  const file = join(stateDir, 'work.lock');
  return existsSync(file) && isAlive(Number(readFileSync(file, 'utf8').trim()));
}

export async function withLock<T>(
  stateDir: string,
  fn: () => Promise<T>,
): Promise<T> {
  const file = join(stateDir, 'work.lock');
  using release = new DisposableStack();
  take(file);
  release.defer(() =>
    rmSync(file, {
      force: true,
    }),
  );
  return await fn();
}
