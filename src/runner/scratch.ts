import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Titled } from '../git/index.ts';
import {
  branchOf,
  deleteBranch,
  removeWorktree,
  worktreeOf,
} from '../git/index.ts';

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
