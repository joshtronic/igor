import { join } from 'node:path';
import type { GateResult } from '../gates/index.ts';
import { runGates } from '../gates/index.ts';
import {
  branchOf,
  commitWork,
  createWorktree,
  deleteBranch,
  fetchBase,
  gitOutput,
  removeWorktree,
  rulesChanged,
  rulesRefusal,
  worktreeOf,
} from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { groupOf, readConfig } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import type { Ctx } from './types.ts';

export type Sibling = {
  main: string;
  name: string;
  path: string;
  repo: string;
};

export type Spot = {
  name: string;
  path: string;
  repo: string;
};

export function spotsOf(
  store: Store,
  stateDir: string,
  item: ItemState,
): Spot[] {
  const project = store.projects().find((p) => p.id === item.projectId);
  return project
    ? groupOf(store, project)
        .filter((other) => other.id !== project.id)
        .map((other) => ({
          name: other.name,
          path: `${worktreeOf(stateDir, item.id)}-repo-${other.name}`,
          repo: other.path,
        }))
    : [];
}

function placesOf(ctx: Ctx): Sibling[] {
  const { deps, item } = ctx;
  return spotsOf(deps.store, deps.stateDir, item).map((spot) => ({
    ...spot,
    main: readConfig(spot.repo, deps.configDir).defaultBranch,
  }));
}

export function siblingsOf(ctx: Ctx): Sibling[] {
  return placesOf(ctx).map((sibling) => {
    fetchBase(sibling.repo, sibling.main);
    createWorktree(
      sibling.repo,
      ctx.deps.stateDir,
      ctx.item,
      `origin/${sibling.main}`,
      sibling.path,
    );
    return sibling;
  });
}

export function cleanUpSpots(spots: Spot[], item: ItemState): void {
  for (const spot of spots) {
    removeWorktree(spot.repo, spot.path);
    deleteBranch(spot.repo, branchOf(item));
  }
}

export type Part = Sibling & {
  number: number;
};

export function partsOf(ctx: Ctx): Part[] {
  const pr = ctx.item.artifacts.pr;
  const repos = isRecord(pr) && Array.isArray(pr.repos) ? pr.repos : [];
  const listed = repos.filter(isRecord);
  return placesOf(ctx).flatMap((sibling) => {
    const found = listed.find((r) => r.name === sibling.name);
    return found
      ? [
          {
            ...sibling,
            number: Number(found.number),
          },
        ]
      : [];
  });
}

export function siblingNotes(siblings: Sibling[]): string[] {
  return siblings.length === 0
    ? []
    : [
        '',
        'Other repos in this project, each in its own worktree you may change:',
        ...siblings.map((s) => `- ${s.name}: ${s.path}`),
      ];
}

export function commitSiblings(
  siblings: Sibling[],
  message: string,
): string | undefined {
  for (const sibling of siblings) {
    const rules = rulesChanged(sibling.path);
    if (rules.length > 0) {
      return `${sibling.name}: ${rulesRefusal(rules)}`;
    }
    const commit = commitWork(sibling.path, message);
    if (!commit.ok) {
      return `${sibling.name}: ${commit.out}`;
    }
  }
  return undefined;
}

function hasCommits(sibling: Sibling): boolean {
  const count = gitOutput(sibling.path, [
    'rev-list',
    '--count',
    `origin/${sibling.main}..HEAD`,
  ]);
  return Number(count) > 0;
}

export function changedSiblings(ctx: Ctx): Sibling[] {
  return siblingsOf(ctx).filter(hasCommits);
}

export function siblingGates(ctx: Ctx, logDir: string): GateResult[] {
  return changedSiblings(ctx).flatMap((sibling) => {
    const cfg = readConfig(sibling.repo, ctx.deps.configDir);
    return runGates(cfg, sibling.path, join(logDir, sibling.name)).map(
      (gate) => ({
        ...gate,
        name: `${sibling.name}: ${gate.name}`,
      }),
    );
  });
}
