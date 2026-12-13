import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';
import type { Failure, Family, Pushback } from './history.ts';
import { fail, replay } from './history.ts';
import { stuckReason } from './runs.ts';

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

function actorAt(workflow: Workflow, step: string): Actor | null {
  if (step === 'done') {
    return null;
  }
  const found = workflow.steps.find((s) => s.name === step);
  if (!found) {
    fail(`workflow ${workflow.name} has no step ${step}`);
  }
  return found.actor;
}

export function restoreStep(
  workflow: Workflow,
  step: string,
  isOnOrigin: boolean,
): string {
  const names = workflow.steps.map((s) => s.name);
  const build =
    workflow.steps.find((s) => s.artifact === 'build')?.name ?? workflow.first;
  const isPastBuild = names.indexOf(step) > names.indexOf(build);
  return isOnOrigin || !isPastBuild ? step : build;
}

export function itemState(
  store: Store,
  workflow: Workflow,
  itemId: number,
): ItemState {
  const item = store.item(itemId);
  if (!item) {
    fail(`no item #${itemId}`);
  }
  const history = replay(
    store.events({
      itemId,
    }),
    workflow,
  );
  if (history.title === undefined) {
    fail(`item #${itemId} has no item.created event`);
  }
  const isOpen = history.abandoned === undefined;
  const actor = isOpen ? actorAt(workflow, history.step) : null;
  return {
    abandoned: history.abandoned ?? null,
    after: history.after ?? null,
    artifacts: history.artifacts,
    bounced: history.bounced ?? null,
    family: history.family ?? null,
    id: item.id,
    openPushbacks: history.open,
    projectId: item.projectId,
    proposed: history.proposed,
    restoresAt: isOpen
      ? null
      : restoreStep(workflow, history.step, history.isOnOrigin),
    shelved: history.shelved ?? null,
    step: history.step,
    stuck: isOpen ? stuckReason(history, actor?.type === 'operator') : null,
    title: history.title,
    with: actor,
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
  store: Store,
  workflow: Workflow,
  itemId: number,
  reason: string,
) => void;

export function reasoned(rule: Reasoned): ReasonedAction {
  return (store, workflow, itemId, reason) => {
    store.transaction(() => {
      refuseIf(rule.check(itemState(store, workflow, itemId)));
      needReason(reason, rule.what);
      store.append({
        itemId,
        data: {
          reason: reason.trim(),
        },
        type: rule.type,
      });
    });
  };
}
