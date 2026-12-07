import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Titled } from '../git/index.ts';
import {
  branchOf,
  deleteBranch,
  gitOutput,
  removeWorktree,
  worktreeOf,
} from '../git/index.ts';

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
  itemId: number,
): void {
  const dir = join(stateDir, 'scratch', String(itemId));
  if (!existsSync(dir)) {
    return;
  }
  for (const seq of readdirSync(dir)) {
    removeWorktree(repo, join(dir, seq));
  }
  rmSync(dir, {
    force: true,
    recursive: true,
  });
}

export function cleanUpItem(
  repo: string,
  stateDir: string,
  item: Titled,
): void {
  removeWorktree(repo, worktreeOf(stateDir, item.id));
  deleteBranch(repo, branchOf(item));
  removeScratch(repo, stateDir, item.id);
}
