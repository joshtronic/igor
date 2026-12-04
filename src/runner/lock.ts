import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function take(file: string): void {
  try {
    writeFileSync(file, `${process.pid}\n`, {
      flag: 'wx',
    });
  } catch {
    const holder = Number(readFileSync(file, 'utf8').trim());
    if (isAlive(holder)) {
      throw new IgorError('runner', 'igor work is already running');
    }
    writeFileSync(file, `${process.pid}\n`);
  }
}

export async function withLock<T>(
  stateDir: string,
  fn: () => Promise<T>,
): Promise<T> {
  const file = join(stateDir, 'work.lock');
  take(file);
  try {
    return await fn();
  } finally {
    rmSync(file, {
      force: true,
    });
  }
}
