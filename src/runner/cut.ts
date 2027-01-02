import {
  branchAt,
  branchOf,
  changedLines,
  commitWork,
  hasRemoteBranch,
  pushRef,
  rulesChanged,
  rulesRefusal,
} from '../git/index.ts';
import {
  childrenOf,
  createChild,
  featureBranchOf,
  itemState,
} from '../item/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type CutDeps = {
  base: string;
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

function unready(cwd: string): Cut | undefined {
  if (changedLines(cwd, 'HEAD') === 0) {
    return refused('Nothing to cut: no changes since the last slice.');
  }
  const rules = rulesChanged(cwd);
  return rules.length > 0 ? refused(rulesRefusal(rules)) : undefined;
}

function nextSlice(deps: CutDeps): {
  base: string;
  number: number;
} {
  const slices = childrenOf(deps.store, deps.workflow, deps.parent).filter(
    (c) => c.family?.slice !== null,
  );
  return {
    base:
      slices.at(-1)?.family?.branch
      ?? featureBranchOf(itemState(deps.store, deps.workflow, deps.parent)),
    number: slices.length + 1,
  };
}

export function cutSlice(deps: CutDeps, summary: string): Cut {
  const blocked = unready(deps.cwd);
  if (blocked) {
    return blocked;
  }
  const parent = itemState(deps.store, deps.workflow, deps.parent);
  const feature = featureBranchOf(parent);
  if (!hasRemoteBranch(deps.cwd, feature)) {
    const pushed = pushRef(
      deps.cwd,
      `refs/remotes/origin/${deps.base}`,
      feature,
    );
    if (!pushed.ok) {
      return refused(`Couldn't push ${feature}:\n${pushed.out}`);
    }
  }
  const slice = nextSlice(deps);
  const sliceNumber = slice.number;
  const title = `build: Slice ${sliceNumber} of item #${deps.parent}`;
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
  const branch = `${branchOf(parent)}-${sliceNumber}`;
  branchAt(deps.cwd, branch);
  const id = createChild(deps.store, deps.workflow, {
    branch,
    summary,
    title,
    base: slice.base,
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
