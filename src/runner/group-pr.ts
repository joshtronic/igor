import { openPr } from '../forge/index.ts';
import { branchOf, pushBranch } from '../git/index.ts';
import { changedSiblings } from './group.ts';
import { recorded } from './record.ts';
import type { Ctx, Worked } from './types.ts';

export type Linked = {
  name: string;
  number: number;
  url: string;
};

function partBody(ctx: Ctx): string {
  const { item, project } = ctx;
  return [
    `Part of a change across repos, opened by Igor for item #${item.id}`,
    `in ${project.name}. That repo's PR lists every part.`,
    '',
  ].join('\n');
}

function refused(ctx: Ctx, outcome: string, reason: string): Worked {
  return recorded(ctx, {
    outcome,
    reason,
    ok: false,
  });
}

export function openParts(ctx: Ctx): Linked[] | Worked {
  const branch = branchOf(ctx.item);
  const linked: Linked[] = [];
  for (const sibling of changedSiblings(ctx)) {
    const pushed = pushBranch(sibling.repo, branch);
    if (!pushed.ok) {
      return refused(ctx, 'push_failed', `${sibling.name}: ${pushed.out}`);
    }
    const pr = openPr(ctx.deps.ghBin ?? 'gh', sibling.repo, {
      branch,
      base: sibling.main,
      body: partBody(ctx),
      title: ctx.item.title,
    });
    if (!pr.ok) {
      return refused(ctx, 'pr_failed', `${sibling.name}: ${pr.out}`);
    }
    linked.push({
      name: sibling.name,
      number: pr.number,
      url: pr.url,
    });
  }
  return linked;
}

export function partsList(linked: Linked[]): string {
  return linked.length === 0
    ? ''
    : [
        'Also in this change:',
        '',
        ...linked.map((part) => `- ${part.name}: ${part.url}`),
        '',
        '',
      ].join('\n');
}
