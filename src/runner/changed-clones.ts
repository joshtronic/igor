import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  addedLines,
  branchOf,
  gitOutput,
  isLockFile,
  worktreeOf,
} from '../git/index.ts';
import type { Copy } from '../proof/index.ts';
import { copiesIn } from '../proof/index.ts';
import type { Ctx } from './types.ts';

const largest = 256 * 1_024;

function textOf(path: string): string | undefined {
  const stat = statSync(path, {
    throwIfNoEntry: false,
  });
  if (!stat?.isFile() || stat.size > largest) {
    return undefined;
  }
  const text = readFileSync(path, 'utf8');
  return text.includes('\u0000') ? undefined : text;
}

function textsIn(head: string): Map<string, string> {
  const files = (
    gitOutput(head, [
      'ls-files',
      '-z',
    ]) ?? ''
  ).split('\u0000');
  return new Map(
    files
      .filter((file) => file !== '' && !isLockFile(file))
      .flatMap((file) => {
        const text = textOf(join(head, file));
        return text === undefined
          ? []
          : [
              [
                file,
                text,
              ] as const,
            ];
      }),
  );
}

export function changedClonesOf(ctx: Ctx): Copy[] {
  const { deps, item, project } = ctx;
  const head = worktreeOf(deps.stateDir, item.id);
  const added = addedLines(project.path, `origin/${ctx.base}`, branchOf(item));
  return copiesIn(textsIn(head), added);
}
