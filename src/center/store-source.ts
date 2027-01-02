import { IgorError } from '../errors/index.ts';
import {
  createItem,
  headlessStep,
  itemState,
  move,
  resume,
  retry,
  shelve,
  start,
} from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { cardOf } from './card.ts';
import type { Action } from './keys.ts';
import { keyHelp } from './render.ts';
import type { Card, Choice, View } from './view.ts';
import { boardOf, inPane } from './view.ts';
import { weekLine } from './week.ts';

export { cardOf };

export type Source = {
  act: (action: Action) => string | undefined;
  reload: (view: View) => View;
  view: () => View;
  select?: (itemId: number) => void;
};

function attempt(run: () => string): string {
  try {
    return run();
  } catch (error) {
    if (error instanceof IgorError) {
      return error.message.replace(/^\[\w+\] /, '');
    }
    throw error;
  }
}

export type SourceOptions = {
  abandon?: (itemId: number, reason: string) => string;
  help?: () => string;
  isWorkerUp?: () => boolean;
  now?: () => Date;
  open?: (itemId: number) => string;
  projectId?: number;
  restore?: (itemId: number) => string;
  selection?: {
    get: () => number | undefined;
    set: (itemId: number) => void;
  };
  watch?: (itemId: number) => string;
};

function nonEmpty(view: View): View {
  const cards = inPane(view, view.pane);
  if (cards.length > 0) {
    return {
      ...view,
      cursor: Math.min(view.cursor, cards.length - 1),
    };
  }
  const pane =
    boardOf(view.pane).find((p) => inPane(view, p).length > 0) ?? view.pane;
  return {
    ...view,
    pane,
    cursor: 0,
  };
}

function focused(view: View, itemId: number | undefined): View {
  for (const pane of boardOf(view.pane)) {
    const at = inPane(view, pane).findIndex((c) => c.id === itemId);
    if (at >= 0) {
      return {
        ...view,
        pane,
        cursor: at,
      };
    }
  }
  return nonEmpty(view);
}

function onItem(
  fn: (itemId: number, text: string) => string,
): (action: Action) => string {
  return (action) =>
    attempt(() =>
      fn(
        'itemId' in action ? action.itemId : 0,
        'text' in action ? action.text : '',
      ),
    );
}

function isRunByIgor(
  store: Store,
  workflow: Workflow,
  options: SourceOptions,
  itemId: number,
): boolean {
  return (
    headlessStep(store, workflow, itemId) !== undefined
    && (options.isWorkerUp?.() ?? true)
  );
}

function opened(
  store: Store,
  workflow: Workflow,
  options: SourceOptions,
  itemId: number,
): string {
  const { watch } = options;
  if (watch && isRunByIgor(store, workflow, options, itemId)) {
    return watch(itemId);
  }
  return options.open
    ? options.open(itemId)
    : 'sessions open only in the real command center';
}

function starters(
  store: Store,
  workflow: Workflow,
): Record<'approve' | 'go', (action: Action) => string> {
  return {
    approve: onItem((id) => {
      if (itemState(store, workflow, id).step !== 'approve') {
        return `#${id} is not waiting for spec approval`;
      }
      const { step } = move(store, workflow, id, 'approve');
      return `#${id} approved; now at ${step}`;
    }),
    go: onItem((id) => {
      const { step } = start(store, workflow, id);
      return `#${id} started; now at ${step}`;
    }),
  };
}

function mergeItem(store: Store, workflow: Workflow, id: number): string {
  const item = itemState(store, workflow, id);
  if (
    ![
      'review',
      'land',
    ].includes(item.step)
    || item.with?.type !== 'operator'
  ) {
    return `#${id} at ${item.step} is not waiting to merge`;
  }
  const { step } = move(store, workflow, id, 'approve');
  return `#${id} approved for merge; now at ${step}`;
}

function handlersFor(
  store: Store,
  workflow: Workflow,
  options: SourceOptions,
): Record<Action['kind'], (action: Action) => string> {
  const { abandon, open } = options;
  return {
    abandon: (action) =>
      abandon && action.kind === 'abandon'
        ? attempt(() => abandon(action.itemId, action.text))
        : 'abandoning works only in the real command center',
    ...starters(store, workflow),
    brainstorm: (action): string => {
      const projectId = 'projectId' in action ? action.projectId : 0;
      const id = createItem(store, projectId, '', 'new idea');
      return open ? open(id) : `#${id} added`;
    },
    help: () => (options.help ? options.help() : keyHelp.join(' · ')),
    merge: onItem((id) => attempt(() => mergeItem(store, workflow, id))),
    open: (action) =>
      opened(store, workflow, options, 'itemId' in action ? action.itemId : 0),
    push: onItem((id, text) => {
      pushBack(store, workflow, id, text);
      return `#${id} pushed back to ${itemState(store, workflow, id).step}`;
    }),
    quit: () => '',
    restore: (action) =>
      options.restore && 'itemId' in action
        ? attempt(() => options.restore?.(action.itemId) ?? '')
        : 'restoring works only in the real command center',
    resume: onItem(
      (id) => `#${id} resumed at ${resume(store, workflow, id).step}`,
    ),
    retry: onItem((id, text) => {
      retry(store, workflow, id, text);
      return `#${id} retried`;
    }),
    shelve: onItem((id, text) => {
      shelve(store, workflow, id, text);
      return `#${id} shelved`;
    }),
  };
}

export function storeSource(
  store: Store,
  workflow: Workflow,
  options: SourceOptions = {},
): Source {
  const now = options.now ?? ((): Date => new Date());
  function cards(): Card[] {
    return store
      .items()
      .map((i) =>
        cardOf(store, workflow, i.id, now(), options.isWorkerUp?.() ?? true),
      );
  }
  function projects(): Choice[] {
    return store.projects().map(({ id, name }) => ({
      id,
      name,
    }));
  }
  function worker(): Pick<View, 'isWorkerUp'> {
    return options.isWorkerUp
      ? {
          isWorkerUp: options.isWorkerUp(),
        }
      : {};
  }
  const handlers = handlersFor(store, workflow, options);
  return {
    act: (action): string => handlers[action.kind](action),
    reload: (view): View =>
      focused(
        {
          ...view,
          ...worker(),
          cards: cards(),
          projects: projects(),
        },
        options.selection?.get(),
      ),
    select: options.selection?.set,
    view: (): View => ({
      cards: cards(),
      cursor: 0,
      filter: '',
      frame: 0,
      home: options.projectId,
      ...worker(),
      instance: 'local',
      pane: 'needs',
      projects: projects(),
      stats: weekLine(store, workflow, now()),
    }),
  };
}
