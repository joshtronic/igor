import { branchAt, branchOf, changedLines, commitWork } from '../git/index.ts';
import {
  childrenOf,
  createChild,
  featureBranchOf,
  itemState,
} from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type CutDeps = {
  cwd: string;
  parent: number;
  store: Store;
  workflow: Workflow;
};

export type Cut = {
  message: string;
  ok: boolean;
};

function refused(message: string): Cut {
  return {
    message,
    ok: false,
  };
}

export function cutSlice(deps: CutDeps, title: string, summary: string): Cut {
  if (changedLines(deps.cwd, 'HEAD') === 0) {
    return refused('Nothing to cut: no changes since the last slice.');
  }
  const committed = commitWork(deps.cwd, title);
  if (!committed.ok) {
    return refused(
      [
        'The commit hooks refused this slice:',
        committed.out,
        'Fix it and cut again.',
      ].join('\n'),
    );
  }
  const parent = itemState(deps.store, deps.workflow, deps.parent);
  const slices = childrenOf(deps.store, deps.workflow, deps.parent).filter(
    (c) => c.family?.slice !== null,
  );
  const sliceNumber = slices.length + 1;
  const branch = `${branchOf(parent)}-${sliceNumber}`;
  branchAt(deps.cwd, branch);
  const id = createChild(deps.store, deps.workflow, {
    branch,
    summary,
    title,
    base: slices.at(-1)?.family?.branch ?? featureBranchOf(parent),
    merges: [],
    parent: deps.parent,
    slice: sliceNumber,
    step: 'gates',
  });
  return {
    message: `Cut slice ${sliceNumber}: ${title} (item #${id}).`,
    ok: true,
  };
}
