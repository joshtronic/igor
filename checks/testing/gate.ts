import { prePush } from '../at-commit.ts';
import { stagedGate } from '../commit-gate.ts';
import type { Ran } from '../evidence-run.ts';
import { run } from '../evidence-run.ts';

export function fixtureGate(dir: string, push?: string): Ran {
  return run(dir, [
    process.execPath,
    import.meta.path,
    ...(push === undefined
      ? []
      : [
          push,
        ]),
  ]);
}

if (import.meta.main) {
  const dir = process.cwd();
  const push = process.argv[2];
  process.exit(
    push === undefined ? stagedGate(dir) : await prePush(dir, push, 'main'),
  );
}
