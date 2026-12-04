import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { gitOutput } from '../git/index.ts';

export function scratchWorktree(
  repo: string,
  stateDir: string,
  itemId: number,
  seq: number,
  base: string,
): string {
  const path = join(stateDir, 'scratch', String(itemId), String(seq));
  mkdirSync(dirname(path), {
    recursive: true,
  });
  gitOutput(repo, [
    'worktree',
    'add',
    '-q',
    '--detach',
    path,
    base,
  ]);
  return path;
}

export function removeScratch(
  repo: string,
  stateDir: string,
  path: string,
): void {
  const root = `${resolve(stateDir, 'scratch')}${sep}`;
  if (!resolve(path).startsWith(root)) {
    throw new IgorError(
      'runner',
      `refusing to remove ${path}: not under ${root}`,
    );
  }
  gitOutput(repo, [
    'worktree',
    'remove',
    '--force',
    path,
  ]);
  rmSync(path, {
    force: true,
    recursive: true,
  });
}

export function removeAllScratch(
  repo: string,
  stateDir: string,
  itemId: number,
): void {
  const dir = join(stateDir, 'scratch', String(itemId));
  if (!existsSync(dir)) {
    return;
  }
  for (const run of readdirSync(dir)) {
    removeScratch(repo, stateDir, join(dir, run));
  }
  rmSync(dir, {
    force: true,
    recursive: true,
  });
}
