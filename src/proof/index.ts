import type { GateResult } from '../gates/index.ts';
import type { DiffStat } from '../git/index.ts';

export type Proof = {
  added: number;
  files: number;
  gates: {
    name: string;
    ok: boolean;
  }[];
  gatesPassed: boolean;
  removed: number;
  testFiles: string[];
  tier: 'low';
};

export function buildProof(
  tier: 'low',
  gates: GateResult[],
  diff: DiffStat,
): Proof {
  return {
    tier,
    added: diff.added,
    files: diff.files,
    gates: gates.map((g) => ({
      name: g.name,
      ok: g.ok,
    })),
    gatesPassed: gates.length > 0 && gates.every((g) => g.ok),
    removed: diff.removed,
    testFiles: diff.testFiles,
  };
}
