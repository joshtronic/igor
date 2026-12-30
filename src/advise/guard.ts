import type { Engine, RunRequest, RunResult } from '../engine/index.ts';
import type { KeyBins } from './key.ts';
import { keyProblem, keySpent } from './key.ts';
import { routingProblem } from './routing.ts';

export type Guard = {
  bins: KeyBins;
  piModels: () => unknown;
};

export function openRouterProblem(
  model: string | undefined,
  guard: Guard,
): string | undefined {
  if (!model?.startsWith('openrouter/')) {
    return undefined;
  }
  return routingProblem(guard.piModels(), model) ?? keyProblem(guard.bins);
}

export function guardedEngine(engine: Engine, guard: Guard): Engine {
  async function run(req: RunRequest): Promise<RunResult> {
    const problem = openRouterProblem(req.model ?? engine.model, guard);
    if (problem === undefined) {
      return await engine.run(req);
    }
    return {
      log: req.logPath,
      reason: problem,
      result: problem === keySpent ? 'usage_limit' : 'auth_failed',
    };
  }
  return {
    ...engine,
    run,
  };
}
