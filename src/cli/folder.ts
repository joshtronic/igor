import { existsSync } from 'node:fs';
import { worktreeOf } from '../git/index.ts';
import type { Store } from '../store/index.ts';

export function itemFolder(
  store: Store,
  stateDir: string,
  itemId: number,
): string | undefined {
  const item = store.item(itemId);
  if (!item) {
    return undefined;
  }
  const worktree = worktreeOf(stateDir, itemId);
  if (existsSync(worktree)) {
    return worktree;
  }
  return store.projects().find((p) => p.id === item.projectId)?.path;
}

export function follow(
  apply: (folder: string) => void,
): (folder: string | undefined) => void {
  let last: string | undefined;
  return (folder) => {
    if (folder === undefined || folder === last) {
      return;
    }
    last = folder;
    apply(folder);
  };
}
