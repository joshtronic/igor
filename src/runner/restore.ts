import { reopenPr } from '../forge/index.ts';
import { createWorktree, fetchBranch, hasRemoteBranch } from '../git/index.ts';
import { checkRestore, restore, restoreStep } from '../item/index.ts';
import { readConfig } from '../project/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { AbandonDeps } from './abandon.ts';
import { placeOf, refuse } from './abandon.ts';

const workflow = changeWorkflow;

function prNumber(artifact: unknown): number | undefined {
  const value =
    typeof artifact === 'object' && artifact !== null && 'number' in artifact
      ? artifact.number
      : undefined;
  return typeof value === 'number' ? value : undefined;
}

export function restoreItem(deps: AbandonDeps, itemId: number): string {
  const item = checkRestore(deps.store, workflow, itemId);
  const { branch, repo } = placeOf(deps.store, item);
  const isOnOrigin = hasRemoteBranch(repo, branch);
  const step = restoreStep(workflow, item.step, isOnOrigin);
  const pr = prNumber(item.artifacts.pr);
  if (isOnOrigin && pr !== undefined) {
    const reopened = reopenPr(deps.ghBin ?? 'gh', repo, pr);
    if (!reopened.ok) {
      refuse(reopened.out);
    }
  }
  if (isOnOrigin) {
    fetchBranch(repo, branch);
    createWorktree(repo, deps.stateDir, item, readConfig(repo).defaultBranch);
  }
  restore(deps.store, workflow, itemId, step);
  const note =
    step === item.step
      ? ''
      : `; the branch was gone, so it restarts at ${step}`;
  return `#${itemId} restored at ${step}${note}`;
}
