import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
