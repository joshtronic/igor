import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Failure, Family, Pushback } from './history.ts';
import { fail, replay, stuckReason } from './history.ts';

export type ItemState = {
  abandoned: string | null;
  after: number | null;
  artifacts: Record<string, unknown>;
  bounced: Failure | null;
  family: Family | null;
  id: number;
  openPushbacks: Pushback[];
  projectId: number;
  proposed: unknown;
  restoresAt: string | null;
  shelved: string | null;
  step: string;
  stuck: string | null;
  title: string;
  with: Actor | null;
};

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

export function restoreStep(
  w: Workflow,
  step: string,
  isOnOrigin: boolean,
): string {
  const names = w.steps.map((s) => s.name);
  const build = w.steps.find((s) => s.artifact === 'build')?.name ?? w.first;
  const isPastBuild = names.indexOf(step) > names.indexOf(build);
  return isOnOrigin || !isPastBuild ? step : build;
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
    after: h.after ?? null,
    artifacts: h.artifacts,
    bounced: h.bounced ?? null,
    family: h.family ?? null,
    id: item.id,
    openPushbacks: h.open,
    projectId: item.projectId,
    proposed: h.proposed,
    restoresAt: isOpen ? null : restoreStep(w, h.step, h.isOnOrigin),
    shelved: h.shelved ?? null,
    step: h.step,
    stuck: isOpen ? stuckReason(h) : null,
    title: h.title,
    with: isOpen ? actorAt(w, h.step) : null,
  };
}

export function closed(state: ItemState): string | undefined {
  if (state.abandoned !== null) {
    return `item #${state.id} is abandoned`;
  }
  return state.step === 'done' ? `item #${state.id} is done` : undefined;
}

export function shelvedNote(state: ItemState): string | undefined {
  return state.shelved === null ? undefined : `item #${state.id} is shelved`;
}

export function refuseIf(...refusals: (string | undefined)[]): void {
  const refused = refusals.find((r) => r !== undefined);
  if (refused) {
    fail(refused);
  }
}

export function needReason(reason: string, what: string): void {
  if (reason.trim() === '') {
    fail(`${what} needs a reason`);
  }
}

export type Reasoned = {
  check: (state: ItemState) => string | undefined;
  type: string;
  what: string;
};

export type ReasonedAction = (
  s: Store,
  w: Workflow,
  itemId: number,
  reason: string,
) => void;

export function reasoned(r: Reasoned): ReasonedAction {
  return (s, w, itemId, reason) => {
    s.transaction(() => {
      refuseIf(r.check(itemState(s, w, itemId)));
      needReason(reason, r.what);
      s.append({
        itemId,
        data: {
          reason: reason.trim(),
        },
        type: r.type,
      });
    });
  };
}
