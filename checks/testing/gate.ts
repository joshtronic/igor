import type { Ran } from '../evidence-run.ts';
import { run } from '../evidence-run.ts';

export function fixtureGate(dir: string, push?: string): Ran {
  const staged = JSON.stringify(import.meta.resolve('../commit-gate.ts'));
  const pushed = JSON.stringify(import.meta.resolve('../at-commit.ts'));
  const gate =
    push === undefined
      ? 'stagedGate(process.cwd())'
      : "await prePush(process.cwd(), process.argv[1], 'main')";
  return run(dir, [
    process.execPath,
    '-e',
    `import { stagedGate } from ${staged};
     import { prePush } from ${pushed};
     process.exit(${gate});`,
    ...(push === undefined
      ? []
      : [
          push,
        ]),
  ]);
}
