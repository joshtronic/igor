import { join } from 'node:path';
import { commitGate } from './commit-gate.ts';
import { evidence, gateSteps } from './evidence.ts';
import { changedLines, throughMerges } from './evidence-diff.ts';
import { addWorktree, removeWorktree, run } from './evidence-run.ts';
import { sizeLimit } from './pr-body.ts';

const deleted = /^0+$/;

export async function withCommit<T>(
  root: string,
  ref: string,
  use: (dir: string) => T | Promise<T>,
): Promise<T> {
  using cleanup = new DisposableStack();
  const dir = addWorktree(root, ref);
  cleanup.defer(() => removeWorktree(root, dir));
  return await use(dir);
}

async function stepsAt(dir: string): Promise<string[][]> {
  return gateSteps(await Bun.file(join(dir, 'package.json')).text());
}

export function pushedCommits(stdin: string): string[] {
  const shas = stdin
    .split('\n')
    .map((line) => line.split(' ')[1] ?? '')
    .filter((sha) => sha !== '' && !deleted.test(sha));
  return [
    ...new Set(shas),
  ];
}

function sizeGate(dir: string, base: string): number {
  if (
    run(dir, [
      'git',
      'rev-parse',
      '--verify',
      '-q',
      base,
    ]).code !== 0
  ) {
    console.error(`there is no ${base} to measure the branch against`);
    return 1;
  }
  const lines = changedLines(dir, base);
  if (lines <= sizeLimit || throughMerges(dir, base) !== '') {
    return 0;
  }
  console.error(
    `the branch changes ${lines} lines against ${base}; `
      + `the limit is ${sizeLimit}`,
  );
  return 1;
}

export async function prePush(
  root: string,
  stdin: string,
  base = 'origin/main',
): Promise<number> {
  for (const sha of pushedCommits(stdin)) {
    const code = await withCommit(
      root,
      sha,
      async (dir) => sizeGate(dir, base) || (await commitGate(dir, sha)),
    );
    if (code !== 0) {
      return code;
    }
  }
  return 0;
}

export function evidenceAt(
  root: string,
  base: string,
  ref: string,
): Promise<string> {
  return withCommit(root, ref, async (dir) => {
    const out = await evidence(dir, base, await stepsAt(dir));
    return out.replaceAll(`${dir}/`, '').replaceAll(dir, '.');
  });
}
