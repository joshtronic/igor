import { IgorError } from '../errors/index.ts';
import { closePr, findOpenPr } from '../forge/index.ts';
import { branchOf, hasRemoteBranch } from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { abandon, checkAbandon, childrenOf } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Spot } from './group.ts';
import { cleanUpSpots, spotsOf } from './group.ts';
import { cleanUpItem } from './scratch.ts';

export type AbandonDeps = {
  stateDir: string;
  store: Store;
  ghBin?: string;
};

export type Place = {
  branch: string;
  repo: string;
};

export function placeOf(store: Store, item: ItemState): Place {
  return {
    branch: branchOf(item),
    repo: store.projects().find((p) => p.id === item.projectId)?.path ?? '',
  };
}

export function refuse(message: string): never {
  throw new IgorError('runner', message);
}

function closeOpenPr(
  bin: string,
  repo: string,
  branch: string,
  reason: string,
): void {
  const found = findOpenPr(bin, repo, branch);
  if (!found.ok) {
    refuse(found.out);
  }
  if (!found.pr) {
    return;
  }
  const comment = `Abandoned by the operator: ${reason}`;
  const closed = closePr(bin, repo, found.pr.number, comment);
  if (!closed.ok) {
    refuse(closed.out);
  }
}

function closeParts(
  bin: string,
  spots: Spot[],
  branch: string,
  reason: string,
): void {
  for (const spot of spots) {
    closeOpenPr(bin, spot.repo, branch, reason);
  }
}

export function abandonItem(
  deps: AbandonDeps,
  itemId: number,
  reason: string,
): string {
  const item = checkAbandon(deps.store, changeWorkflow, itemId, reason);
  const open = childrenOf(deps.store, changeWorkflow, itemId).filter(
    (c) => c.abandoned === null && c.step !== 'done',
  );
  for (const child of open) {
    abandonItem(deps, child.id, reason);
  }
  const { branch, repo } = placeOf(deps.store, item);
  const hasPr = item.artifacts.pr !== undefined;
  if (hasPr) {
    closeOpenPr(deps.ghBin ?? 'gh', repo, branch, reason.trim());
  }
  cleanUpItem(repo, deps.stateDir, item);
  const spots = spotsOf(deps.store, deps.stateDir, item);
  if (hasPr) {
    closeParts(deps.ghBin ?? 'gh', spots, branch, reason.trim());
  }
  cleanUpSpots(spots, item);
  const isOnOrigin = hasRemoteBranch(repo, branch);
  abandon(deps.store, itemId, {
    isOnOrigin,
    reason,
  });
  const kept = isOnOrigin ? '; the branch stays on origin' : '';
  return `#${itemId} abandoned${kept}`;
}
