import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { headlessStep } from '../item/index.ts';
import { runCount } from '../runner/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type { Follow } from './follow.ts';
export { followLog } from './follow.ts';

function seqOf(name: string): number {
  return Number.parseInt(name, 10);
}

export function logFor(
  store: Store,
  workflow: Workflow,
  stateDir: string,
  itemId: number,
): string | undefined {
  const dir = join(stateDir, 'logs', String(itemId));
  const step = headlessStep(store, workflow, itemId);
  if (step !== undefined) {
    return join(dir, `${runCount(store, itemId) + 1}-${step}.jsonl`);
  }
  const logs = existsSync(dir)
    ? readdirSync(dir).filter((name) => /^\d+-.+\.jsonl$/.test(name))
    : [];
  const latest = logs.sort((a, b) => seqOf(a) - seqOf(b)).at(-1);
  return latest === undefined ? undefined : join(dir, latest);
}
