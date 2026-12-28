import { join } from 'node:path';
import type { GateResult } from '../gates/index.ts';
import { runGates } from '../gates/index.ts';
import {
  commitWork,
  createWorktree,
  fetchBase,
  gitOutput,
  rulesChanged,
  rulesRefusal,
  worktreeOf,
} from '../git/index.ts';
import { groupOf, readConfig } from '../project/index.ts';
import type { Ctx } from './types.ts';

export type Sibling = {
  main: string;
  name: string;
  path: string;
  repo: string;
};

export function siblingsOf(ctx: Ctx): Sibling[] {
  const { deps, item, project } = ctx;
  return groupOf(deps.store, project)
    .filter((other) => other.id !== project.id)
    .map((other) => {
      const main = readConfig(other.path, deps.configDir).defaultBranch;
      fetchBase(other.path, main);
      const path = `${worktreeOf(deps.stateDir, item.id)}-repo-${other.name}`;
      createWorktree(other.path, deps.stateDir, item, `origin/${main}`, path);
      return {
        main,
        path,
        name: other.name,
        repo: other.path,
      };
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
