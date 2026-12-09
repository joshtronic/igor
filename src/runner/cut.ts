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
  w: Workflow;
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

export function cutSlice(d: CutDeps, title: string, summary: string): Cut {
  if (changedLines(d.cwd, 'HEAD') === 0) {
    return refused('Nothing to cut: no changes since the last slice.');
  }
  const committed = commitWork(d.cwd, title);
  if (!committed.ok) {
    return refused(
      [
        'The commit hooks refused this slice:',
        committed.out,
        'Fix it and cut again.',
      ].join('\n'),
    );
  }
  const parent = itemState(d.store, d.w, d.parent);
  const slices = childrenOf(d.store, d.w, d.parent).filter(
    (c) => c.family?.slice !== null,
  );
  const n = slices.length + 1;
  const branch = `${branchOf(parent)}-${n}`;
  branchAt(d.cwd, branch);
  const id = createChild(d.store, d.w, {
    branch,
    summary,
    title,
    base: slices.at(-1)?.family?.branch ?? featureBranchOf(parent),
    merges: [],
    parent: d.parent,
    slice: n,
    step: 'gates',
  });
  return {
    message: `Cut slice ${n}: ${title} (item #${id}).`,
    ok: true,
  };
}
