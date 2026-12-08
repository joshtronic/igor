import type { Store } from '../store/index.ts';
import type { Outcome, Workflow } from '../workflow/index.ts';
import { nextStep } from '../workflow/index.ts';
import { setAfter } from './after.ts';
import type { Failure, Pushback } from './history.ts';
import { fail } from './history.ts';
import { slicesOf } from './split.ts';
import type { ItemState } from './state.ts';
import { closed, itemState, reasoned, shelvedNote } from './state.ts';

export { isHeld, setAfter } from './after.ts';
export { slicesOf } from './split.ts';
export { itemState, restoreStep } from './state.ts';
export type { Abandoned } from './stop.ts';
export {
  abandon,
  checkAbandon,
  checkRestore,
  restore,
  resume,
  shelve,
} from './stop.ts';
export type { Failure, ItemState, Pushback };

const titleLength = 50;

function titleOf(idea: string): string {
  const first = (idea.trim().split('\n')[0] ?? '').trim();
  if (first.length <= titleLength) {
    return first;
  }
  const room = titleLength - 1;
  const space = first.slice(0, room + 1).lastIndexOf(' ');
  const cut = first.slice(0, space > 0 ? space : room);
  return `${cut.replace(/[\s,.;:]+$/, '')}…`;
}

export function createItem(s: Store, projectId: number, idea: string): number {
  const title = titleOf(idea);
  if (title === '') {
    fail('an idea needs some text');
  }
  return s.transaction(() => {
    const itemId = s.addItem(projectId);
    s.append({
      itemId,
      data: {
        idea,
        title,
      },
      type: 'item.created',
    });
    return itemId;
  });
}

function refusal(state: ItemState, outcome: Outcome): string | undefined {
  const isOperator = [
    'approve',
    'pushback',
  ].includes(outcome);
  const refused =
    closed(state) ?? (isOperator ? shelvedNote(state) : undefined);
  if (refused) {
    return refused;
  }
  const isBlocked = outcome === 'approve' && state.step === 'review';
  if (isBlocked && state.openPushbacks.length > 0) {
    const ids = state.openPushbacks.map((p) => `#${p.id}`).join(', ');
    return `item #${state.id} has open pushbacks: ${ids}`;
  }
  return undefined;
}

function settleSpec(
  s: Store,
  w: Workflow,
  itemId: number,
  spec: unknown,
): void {
  const step = w.steps.find((x) => x.artifact === 'spec')?.name ?? '';
  s.append({
    itemId,
    data: {
      step,
      artifact: spec,
    },
    type: 'artifact.settled',
  });
}

function takeApproved(s: Store, w: Workflow, state: ItemState): void {
  if (state.proposed !== undefined) {
    settleSpec(s, w, state.id, state.proposed);
  }
  const [first, ...rest] = slicesOf(state.artifacts.spec);
  if (!first) {
    return;
  }
  settleSpec(s, w, state.id, first.spec);
  let before = state.id;
  for (const slice of rest) {
    const id = createItem(s, state.projectId, slice.title);
    settleSpec(s, w, id, slice.spec);
    move(s, w, id, 'success');
    move(s, w, id, 'approve');
    setAfter(s, w, id, before);
    before = id;
  }
}

export function move(
  s: Store,
  w: Workflow,
  itemId: number,
  outcome: Outcome,
): ItemState {
  return s.transaction(() => {
    const state = itemState(s, w, itemId);
    const refused = refusal(state, outcome);
    if (refused) {
      fail(refused);
    }
    if (outcome === 'approve') {
      takeApproved(s, w, state);
    }
    const to = nextStep(w, state.step, outcome);
    if (to === null) {
      fail(`item #${itemId} at ${state.step} has no ${outcome} edge`);
    }
    const data = {
      outcome,
      to,
      from: state.step,
    };
    s.append({
      data,
      itemId,
      type: 'item.moved',
    });
    return itemState(s, w, itemId);
  });
}

export function settle(
  s: Store,
  w: Workflow,
  itemId: number,
  artifact: unknown,
): void {
  s.transaction(() => {
    const { step } = itemState(s, w, itemId);
    if (!w.steps.find((x) => x.name === step)?.artifact) {
      fail(`step ${step} makes no artifact`);
    }
    s.append({
      itemId,
      data: {
        artifact,
        step,
      },
      type: 'artifact.settled',
    });
  });
}

export const retry = reasoned({
  check: (state) =>
    shelvedNote(state)
    ?? (state.stuck === null ? `item #${state.id} is not stuck` : undefined),
  type: 'item.retried',
  what: 'a retry',
});
