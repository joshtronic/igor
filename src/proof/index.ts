import type { GateResult } from '../gates/index.ts';
import type { DiffStat } from '../git/index.ts';

export type { Copy } from './clones.ts';
export { copiesIn } from './clones.ts';
export type { Covered, Hits } from './coverage.ts';
export { changedCoverage, hitsOf } from './coverage.ts';

export type Leg = {
  exitCode: number | null;
  log: string;
  name: string;
  ok: boolean;
};

export type RedGreen = {
  added: string[];
  base: Leg | null;
  head: Leg;
  tests: string[];
};

export type Proof = {
  added: number;
  files: number;
  gates: {
    name: string;
    ok: boolean;
  }[];
  gatesPassed: boolean;
  redGreen: RedGreen | string;
  removed: number;
  testFiles: string[];
  tier: 'low';
};

export function buildProof(
  tier: 'low',
  gates: GateResult[],
  diff: DiffStat,
  redGreen: RedGreen | string,
): Proof {
  return {
    redGreen,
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
