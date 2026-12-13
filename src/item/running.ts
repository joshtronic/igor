import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { itemState } from './state.ts';

const runEvents = [
  'item.abandoned',
  'item.moved',
  'run.recorded',
  'run.started',
];

export function runningStep(store: Store, itemId: number): string | undefined {
  const last = store
    .events({
      itemId,
    })
    .findLast((e) => runEvents.includes(e.type));
  if (last?.type !== 'run.started') {
    return undefined;
  }
  return isRecord(last.data) ? String(last.data.step) : '';
}

export function headlessStep(
  store: Store,
  workflow: Workflow,
  itemId: number,
): string | undefined {
  const step = runningStep(store, itemId);
  const isIgors = itemState(store, workflow, itemId).with?.type === 'igor';
  return isIgors ? step : undefined;
}
