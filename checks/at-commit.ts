import { join } from 'node:path';
import { evidence, gateSteps } from './evidence.ts';
import { addWorktree, removeWorktree } from './evidence-run.ts';
import { runGate } from './hermetic.ts';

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

export async function prePush(root: string, stdin: string): Promise<number> {
  for (const sha of pushedCommits(stdin)) {
    const code = await withCommit(root, sha, async (dir) =>
      runGate(dir, await stepsAt(dir)),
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
