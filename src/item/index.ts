import type { Store } from '../store/index.ts';
import type { Actor, Outcome, Workflow } from '../workflow/index.ts';
import { nextStep } from '../workflow/index.ts';
import type { Failure, Pushback } from './history.ts';
import { fail, replay, stuckReason } from './history.ts';

export type { Failure, Pushback };

export type ItemState = {
  abandoned: string | null;
  artifacts: Record<string, unknown>;
  bounced: Failure | null;
  id: number;
  openPushbacks: Pushback[];
  projectId: number;
  step: string;
  stuck: string | null;
  title: string;
  with: Actor | null;
};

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

function actorAt(w: Workflow, step: string): Actor | null {
  if (step === 'done') {
    return null;
  }
  const found = w.steps.find((s) => s.name === step);
  if (!found) {
    fail(`workflow ${w.name} has no step ${step}`);
  }
  return found.actor;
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

export function itemState(s: Store, w: Workflow, itemId: number): ItemState {
  const item = s.item(itemId);
  if (!item) {
    fail(`no item #${itemId}`);
  }
  const h = replay(
    s.events({
      itemId,
    }),
    w,
  );
  if (h.title === undefined) {
    fail(`item #${itemId} has no item.created event`);
  }
  const isOpen = h.abandoned === undefined;
  return {
    abandoned: h.abandoned ?? null,
    artifacts: h.artifacts,
    bounced: h.bounced ?? null,
    id: item.id,
    openPushbacks: h.open,
    projectId: item.projectId,
    step: h.step,
    stuck: isOpen ? stuckReason(h) : null,
    title: h.title,
    with: isOpen ? actorAt(w, h.step) : null,
  };
}

function closed(state: ItemState): string | undefined {
  if (state.abandoned !== null) {
    return `item #${state.id} is abandoned`;
  }
  return state.step === 'done' ? `item #${state.id} is done` : undefined;
}

export function checkAbandon(
  s: Store,
  w: Workflow,
  itemId: number,
  reason: string,
): ItemState {
  const state = itemState(s, w, itemId);
  const refused = closed(state);
  if (refused) {
    fail(refused);
  }
  if (reason.trim() === '') {
    fail('abandoning needs a reason');
  }
  return state;
}

export function abandon(
  s: Store,
  itemId: number,
  reason: string,
  deleteBranch: boolean,
): void {
  s.append({
    itemId,
    data: {
      deleteBranch,
      reason: reason.trim(),
    },
    type: 'item.abandoned',
  });
}

function refusal(state: ItemState, outcome: Outcome): string | undefined {
  const refused = closed(state);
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

export function retry(
  s: Store,
  w: Workflow,
  itemId: number,
  reason: string,
): void {
  s.transaction(() => {
    if (itemState(s, w, itemId).stuck === null) {
      fail(`item #${itemId} is not stuck`);
    }
    if (reason.trim() === '') {
      fail('a retry needs a reason');
    }
    s.append({
      itemId,
      data: {
        reason,
      },
      type: 'item.retried',
    });
  });
}
