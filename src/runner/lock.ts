import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';

function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === 'EPERM';
  }
}

export type Locked = {
  id: number;
  name: string;
};

function lockOf(stateDir: string, projectId: number): string {
  return join(stateDir, 'locks', `${projectId}.lock`);
}

export function holderOf(file: string): number | undefined {
  if (!existsSync(file)) {
    return undefined;
  }
  const pid = Number(readFileSync(file, 'utf8').trim());
  return isAlive(pid) ? pid : undefined;
}

export function take(file: string, busy: string): void {
  try {
    writeFileSync(file, `${process.pid}\n`, {
      flag: 'wx',
    });
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') {
      throw error;
    }
    if (holderOf(file) !== undefined) {
      throw new IgorError('runner', busy);
    }
    writeFileSync(file, `${process.pid}\n`);
  }
}

export function isWorkerUp(stateDir: string, projectId: number): boolean {
  return holderOf(lockOf(stateDir, projectId)) !== undefined;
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
  for (const project of projects) {
    const file = lockOf(stateDir, project.id);
    take(file, `a worker is already running for ${project.name}`);
    release.defer(() =>
      rmSync(file, {
        force: true,
      }),
    );
  }
  return await fn();
}
