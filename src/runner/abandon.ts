import { IgorError } from '../errors/index.ts';
import { closePr, findOpenPr } from '../forge/index.ts';
import { branchOf, deleteRemoteBranch, hasRemoteBranch } from '../git/index.ts';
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

type Remote = {
  isOnOrigin: boolean;
  note: string;
};

function remoteNote(repo: string, branch: string, isDeleting: boolean): Remote {
  if (!hasRemoteBranch(repo, branch)) {
    return {
      isOnOrigin: false,
      note: '',
    };
  }
  if (!isDeleting) {
    return {
      isOnOrigin: true,
      note: '; the branch stays on origin',
    };
  }
  const deleted = deleteRemoteBranch(repo, branch);
  return {
    isOnOrigin: !deleted.ok,
    note: deleted.ok
      ? '; branch deleted'
      : `; the branch is still on origin: ${deleted.out}`,
  };
}

export function abandonItem(
  deps: AbandonDeps,
  itemId: number,
  reason: string,
  deleteBranch: boolean,
): string {
  const item = checkAbandon(deps.store, changeWorkflow, itemId, reason);
  const open = childrenOf(deps.store, changeWorkflow, itemId).filter(
    (c) => c.abandoned === null && c.step !== 'done',
  );
  for (const child of open) {
    abandonItem(deps, child.id, reason, deleteBranch);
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
  if (deleteBranch) {
    for (const spot of spots.filter((on) => hasRemoteBranch(on.repo, branch))) {
      deleteRemoteBranch(spot.repo, branch);
    }
  }
  const remote = remoteNote(repo, branch, deleteBranch);
  abandon(deps.store, itemId, {
    deleteBranch,
    reason,
    isOnOrigin: remote.isOnOrigin,
  });
  return `#${itemId} abandoned${remote.note}`;
}
