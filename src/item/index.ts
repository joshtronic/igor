import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Outcome, Workflow } from '../workflow/index.ts';
import { nextStep, outcomes } from '../workflow/index.ts';

export type ItemState = {
  id: number;
  projectId: number;
  step: string;
  title: string;
  with: Actor | null;
};

type Created = { idea: string; title: string };

type Moved = { from: string; outcome: Outcome; to: string };

const titleLength = 50;

function fail(message: string): never {
  throw new IgorError('item', message);
}

function titleOf(idea: string): string {
  const first = (idea.trim().split('\n')[0] ?? '').trim();
  if (first.length <= titleLength) {
    return first;
  }
  const space = first.slice(0, titleLength + 1).lastIndexOf(' ');
  return first.slice(0, space > 0 ? space : titleLength).trimEnd();
}

function created(data: unknown, itemId: number): Created {
  if (
    !isRecord(data)
    || typeof data.idea !== 'string'
    || typeof data.title !== 'string'
  ) {
    fail(`item #${itemId} has a malformed item.created event`);
  }
  return { idea: data.idea, title: data.title };
}

function moved(data: unknown, itemId: number): Moved {
  const outcome = isRecord(data)
    ? outcomes.find((o) => o === data.outcome)
    : undefined;
  if (
    !isRecord(data)
    || typeof data.from !== 'string'
    || typeof data.to !== 'string'
    || !outcome
  ) {
    fail(`item #${itemId} has a malformed item.moved event`);
  }
  return { outcome, from: data.from, to: data.to };
}

function stepOf(s: Store, w: Workflow, itemId: number): string {
  let step = w.first;
  for (const event of s.events({ itemId })) {
    if (event.type !== 'item.moved') {
      continue;
    }
    const { from, to } = moved(event.data, itemId);
    if (from !== step) {
      fail(`item #${itemId} moved from ${from}, but it was at ${step}`);
    }
    step = to;
  }
  return step;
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
    s.append({ itemId, data: { idea, title }, type: 'item.created' });
    return itemId;
  });
}

export function itemState(s: Store, w: Workflow, itemId: number): ItemState {
  const item = s.item(itemId);
  if (!item) {
    fail(`no item #${itemId}`);
  }
  const first = s.events({ itemId }).find((e) => e.type === 'item.created');
  if (!first) {
    fail(`item #${itemId} has no item.created event`);
  }
  const { title } = created(first.data, itemId);
  const step = stepOf(s, w, itemId);
  return {
    step,
    title,
    id: item.id,
    projectId: item.projectId,
    with: actorAt(w, step),
  };
}

export function move(
  s: Store,
  w: Workflow,
  itemId: number,
  outcome: Outcome,
): ItemState {
  return s.transaction(() => {
    const { step } = itemState(s, w, itemId);
    if (step === 'done') {
      fail(`item #${itemId} is done`);
    }
    const to = nextStep(w, step, outcome);
    if (to === null) {
      fail(`item #${itemId} at ${step} has no ${outcome} edge`);
    }
    const data = { outcome, to, from: step };
    s.append({ data, itemId, type: 'item.moved' });
    return itemState(s, w, itemId);
  });
}
