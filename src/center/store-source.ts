import { IgorError } from '../errors/index.ts';
import {
  createItem,
  itemState,
  move,
  resume,
  retry,
  shelve,
} from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { cardOf } from './card.ts';
import type { Action } from './keys.ts';
import { keyHelp } from './render.ts';
import type { Card, View } from './view.ts';
import { inPane, panes } from './view.ts';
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
  } catch (e) {
    if (e instanceof IgorError) {
      return e.message.replace(/^\[\w+\] /, '');
    }
    throw e;
  }
}

export type SourceOptions = {
  abandon?: (itemId: number, reason: string, deleteBranch: boolean) => string;
  help?: () => string;
  isWorkerUp?: (projectId: number) => boolean;
  now?: () => Date;
  open?: (itemId: number) => string;
  projectId?: number;
  restore?: (itemId: number) => string;
  selection?: {
    get: () => number | undefined;
    set: (itemId: number) => void;
  };
};

function nonEmpty(view: View): View {
  const cards = inPane(view, view.pane);
  if (cards.length > 0) {
    return {
      ...view,
      cursor: Math.min(view.cursor, cards.length - 1),
    };
  }
  const pane = panes.find((p) => inPane(view, p).length > 0) ?? view.pane;
  return {
    ...view,
    pane,
    cursor: 0,
  };
}

function focused(view: View, itemId: number | undefined): View {
  for (const pane of panes) {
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
): (a: Action) => string {
  return (a) =>
    attempt(() => fn('itemId' in a ? a.itemId : 0, 'text' in a ? a.text : ''));
}

function handlersFor(
  s: Store,
  w: Workflow,
  options: SourceOptions,
): Record<Action['kind'], (a: Action) => string> {
  const { open, projectId } = options;
  return {
    abandon: (a) =>
      options.abandon && a.kind === 'abandon'
        ? attempt(
            () => options.abandon?.(a.itemId, a.text, a.deleteBranch) ?? '',
          )
        : 'abandoning works only in the real command center',
    approve: onItem((id) => {
      return `#${id} approved; now at ${move(s, w, id, 'approve').step}`;
    }),
    help: () => (options.help ? options.help() : keyHelp.join(' · ')),
    idea: (a): string => {
      if (projectId === undefined) {
        return 'run igor init in a repo to add ideas there';
      }
      const id = createItem(s, projectId, 'text' in a ? a.text : '');
      return open ? open(id) : `#${id} added`;
    },
    open: (a) =>
      open && 'itemId' in a
        ? open(a.itemId)
        : 'sessions open only in the real command center',
    push: onItem((id, text) => {
      pushBack(s, w, id, text);
      return `#${id} pushed back to ${itemState(s, w, id).step}`;
    }),
    quit: () => '',
    restore: (a) =>
      options.restore && 'itemId' in a
        ? attempt(() => options.restore?.(a.itemId) ?? '')
        : 'restoring works only in the real command center',
    resume: onItem((id) => `#${id} resumed at ${resume(s, w, id).step}`),
    retry: onItem((id, text) => {
      retry(s, w, id, text);
      return `#${id} retried`;
    }),
    shelve: onItem((id, text) => {
      shelve(s, w, id, text);
      return `#${id} shelved`;
    }),
  };
}

export function storeSource(
  s: Store,
  w: Workflow,
  options: SourceOptions = {},
): Source {
  const now = options.now ?? ((): Date => new Date());
  function cards(): Card[] {
    return s
      .items()
      .map((i) =>
        cardOf(s, w, i.id, now(), options.isWorkerUp?.(i.projectId) ?? true),
      );
  }
  const handlers = handlersFor(s, w, options);
  return {
    act: (action): string => handlers[action.kind](action),
    reload: (view): View =>
      focused(
        {
          ...view,
          cards: cards(),
        },
        options.selection?.get(),
      ),
    select: options.selection?.set,
    view: (): View => ({
      cards: cards(),
      cursor: 0,
      filter: '',
      frame: 0,
      instance: 'local',
      pane: 'needs',
      stats: weekLine(s, w, now()),
    }),
  };
}
