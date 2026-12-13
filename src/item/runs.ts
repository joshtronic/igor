import { isRecord } from '../json/index.ts';
import type { Data, Malformed } from './apply.ts';
import { malformed } from './apply.ts';
import type { History } from './history.ts';

export function ran(history: History, data: Data): Malformed | undefined {
  const { result, step } = data;
  if (typeof step !== 'string' || !isRecord(result)) {
    return malformed;
  }
  if (typeof result.ok !== 'boolean') {
    return malformed;
  }
  const reason =
    typeof result.reason === 'string' ? result.reason : 'no reason';
  history.lastReason = {
    reason,
    step,
  };
  history.failedRun =
    result.ok || typeof result.waitUntil === 'string'
      ? undefined
      : {
          reason,
          step,
        };
  history.interrupted = 0;
  history.running = undefined;
  return undefined;
}

export function started(history: History, data: Data): Malformed | undefined {
  if (typeof data.step !== 'string') {
    return malformed;
  }
  history.running = data.step;
  return undefined;
}

export function interrupted(
  history: History,
  data: Data,
): Malformed | undefined {
  if (typeof data.step !== 'string') {
    return malformed;
  }
  history.interrupted += 1;
  history.running = undefined;
  return undefined;
}

export function stuckReason(
  history: History,
  isOperators: boolean,
): string | null {
  if (history.interrupted >= 2) {
    return `${history.step} run interrupted twice`;
  }
  if (!isOperators && history.failedRun?.step === history.step) {
    return `${history.step} run failed: ${history.failedRun.reason}`;
  }
  const twice = Object.entries(history.failures).find(([, n]) => n >= 2);
  return twice ? `${twice[0]} failed twice in a row` : null;
}
