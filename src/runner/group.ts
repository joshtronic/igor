import {
  commitWork,
  createWorktree,
  fetchBase,
  rulesChanged,
  rulesRefusal,
  worktreeOf,
} from '../git/index.ts';
import { groupOf, readConfig } from '../project/index.ts';
import type { Ctx } from './types.ts';

export type Sibling = {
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
