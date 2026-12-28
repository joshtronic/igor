import type { Store } from '../store/index.ts';
import type { Outcome, Workflow } from '../workflow/index.ts';
import { nextStep } from '../workflow/index.ts';
import { backOf, isBack, waitedOf } from './back.ts';
import type { Failure, Family, Pushback } from './history.ts';
import { fail, replay } from './history.ts';
import type { ItemState } from './state.ts';
import { closed, itemState, reasoned, shelvedNote } from './state.ts';

export { isHeld, setAfter } from './after.ts';
export type { Child } from './family.ts';
export {
  baseOf,
  belowOf,
  childrenOf,
  createChild,
  featureBranchOf,
  partOf,
} from './family.ts';
export { headlessStep, runningStep } from './running.ts';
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
export type { Failure, Family, ItemState, Pushback };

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

export function createItem(
  store: Store,
  projectId: number,
  idea: string,
  title = titleOf(idea),
): number {
  if (title === '') {
    fail('an idea needs some text');
  }
  return store.transaction(() => {
    const itemId = store.addItem(projectId);
    store.append({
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

export function retitle(store: Store, itemId: number, text: string): void {
  store.append({
    itemId,
    data: {
      title: titleOf(text),
    },
    type: 'item.retitled',
  });
}

function refusal(state: ItemState, outcome: Outcome): string | undefined {
  const isOperator = [
    'approve',
    'go',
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
  store: Store,
  workflow: Workflow,
  itemId: number,
  spec: unknown,
): void {
  const step = workflow.steps.find((x) => x.artifact === 'spec')?.name ?? '';
  store.append({
    itemId,
    data: {
      step,
      artifact: spec,
    },
    type: 'artifact.settled',
  });
}

function takeApproved(
  store: Store,
  workflow: Workflow,
  state: ItemState,
): void {
  if (state.proposed !== undefined) {
    settleSpec(store, workflow, state.id, state.proposed);
  }
}

export function move(
  store: Store,
  workflow: Workflow,
  itemId: number,
  outcome: Outcome,
  why = '',
): ItemState {
  return store.transaction(() => {
    const state = itemState(store, workflow, itemId);
    const refused = refusal(state, outcome);
    if (refused) {
      fail(refused);
    }
    if (outcome === 'approve') {
      takeApproved(store, workflow, state);
    }
    const to = nextStep(workflow, state.step, outcome);
    if (to === null) {
      fail(`item #${itemId} at ${state.step} has no ${outcome} edge`);
    }
    const data = {
      outcome,
      to,
      from: state.step,
      ...(isBack(outcome)
        ? {
            back: backOf(store, itemId, state.step, why),
          }
        : {}),
      ...waitedOf(store, workflow, itemId, state.step),
    };
    store.append({
      data,
      itemId,
      type: 'item.moved',
    });
    return itemState(store, workflow, itemId);
  });
}

function edge(
  workflow: Workflow,
  step: string,
  outcome: Outcome,
): string | undefined {
  return workflow.steps.find((x) => x.name === step)?.next[outcome];
}

export function start(
  store: Store,
  workflow: Workflow,
  itemId: number,
): ItemState {
  return store.transaction(() => {
    const { step } = itemState(store, workflow, itemId);
    const approved = edge(workflow, step, 'approve') ?? '';
    if (edge(workflow, approved, 'go')) {
      move(store, workflow, itemId, 'approve');
    } else if (!edge(workflow, step, 'go')) {
      fail(`item #${itemId} at ${step} is not waiting to start`);
    }
    return move(store, workflow, itemId, 'go');
  });
}

export function settle(
  store: Store,
  workflow: Workflow,
  itemId: number,
  artifact: unknown,
): void {
  store.transaction(() => {
    const { step } = itemState(store, workflow, itemId);
    if (!workflow.steps.find((x) => x.name === step)?.artifact) {
      fail(`step ${step} makes no artifact`);
    }
    store.append({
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

export function noteInterrupted(
  store: Store,
  workflow: Workflow,
  itemId: number,
): void {
  store.transaction(() => {
    const events = store.events({
      itemId,
    });
    const { running } = replay(events, workflow);
    if (running !== undefined) {
      store.append({
        itemId,
        data: {
          step: running,
        },
        type: 'run.interrupted',
      });
    }
  });
}
