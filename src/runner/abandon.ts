import { IgorError } from '../errors/index.ts';
import { closePr, findOpenPr } from '../forge/index.ts';
import { branchOf, deleteRemoteBranch, hasRemoteBranch } from '../git/index.ts';
import { abandon, checkAbandon } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { cleanUpItem } from './scratch.ts';

export type AbandonDeps = {
  stateDir: string;
  store: Store;
  ghBin?: string;
};

function refuse(message: string): never {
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

function remoteNote(repo: string, branch: string, isDeleting: boolean): string {
  if (!hasRemoteBranch(repo, branch)) {
    return '';
  }
  if (!isDeleting) {
    return '; the branch stays on origin';
  }
  const deleted = deleteRemoteBranch(repo, branch);
  return deleted.ok
    ? '; branch deleted'
    : `; the branch is still on origin: ${deleted.out}`;
}

export function abandonItem(
  deps: AbandonDeps,
  itemId: number,
  reason: string,
  deleteBranch: boolean,
): string {
  const item = checkAbandon(deps.store, changeWorkflow, itemId, reason);
  const repo =
    deps.store.projects().find((p) => p.id === item.projectId)?.path ?? '';
  const branch = branchOf(item);
  const hasPr = item.artifacts.pr !== undefined;
  if (hasPr) {
    closeOpenPr(deps.ghBin ?? 'gh', repo, branch, reason.trim());
  }
  cleanUpItem(repo, deps.stateDir, item);
  const note = remoteNote(repo, branch, deleteBranch);
  abandon(deps.store, itemId, reason, deleteBranch);
  return `#${itemId} abandoned${note}`;
}
