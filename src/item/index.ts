import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import type { Actor, Workflow } from '../workflow/index.ts';

export type ItemState = {
  id: number;
  projectId: number;
  step: string;
  title: string;
  with: Actor;
};

type Created = { idea: string; title: string };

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

function actorAt(w: Workflow, step: string): Actor {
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
  return {
    title,
    id: item.id,
    projectId: item.projectId,
    step: w.first,
    with: actorAt(w, w.first),
  };
}
