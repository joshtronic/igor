import { inPicker, startBrainstorm } from './brainstorm.ts';
import { inPrompt } from './prompt.ts';
import { stop } from './stop.ts';
import type { Card, View } from './view.ts';
import { boardOf, inPane, listed, otherBoard, selected } from './view.ts';

export type Action =
  | {
      itemId: number;
      kind: 'approve' | 'go' | 'merge' | 'open' | 'restore' | 'resume';
    }
  | {
      itemId: number;
      kind: 'abandon' | 'push' | 'retry' | 'shelve';
      text: string;
    }
  | {
      kind: 'help';
    }
  | {
      kind: 'brainstorm';
      projectId: number;
    }
  | {
      kind: 'quit';
    };

export type Result = {
  view: View;
  action?: Action;
};

const up = new Set([
  'k',
  '\x1b[A',
]);

const down = new Set([
  'j',
  '\x1b[B',
]);

const direct: Record<string, Action> = {
  '?': {
    kind: 'help',
  },
  q: {
    kind: 'quit',
  },
};

const esc = String.fromCharCode(27);

const keyPattern = new RegExp(`${esc}\\[[0-9;]*[A-Za-z~]|${esc}|[\\s\\S]`, 'g');

export function splitKeys(chunk: string): string[] {
  return chunk.match(keyPattern) ?? [];
}

function decide(view: View, card: Card, key: string): Result {
  const isWaiting = card.status === 'waiting';
  const isGo = key === 'g';
  const isMerge = key === 'm';
  const kind = isGo ? 'go' : isMerge ? 'merge' : 'approve';
  const isOk = isGo
    ? card.status === 'ready' || (isWaiting && card.step === 'approve')
    : isMerge
      ? isWaiting
        && [
          'review',
          'land',
        ].includes(card.step)
      : isWaiting && card.step === 'approve';
  return isOk
    ? {
        view,
        action: {
          kind,
          itemId: card.id,
        },
      }
    : {
        view: {
          ...view,
          message: `#${card.id} isn't waiting ${
            isGo ? 'to start' : isMerge ? 'to merge' : 'for approval'
          }`,
        },
      };
}

function onItem(view: View, key: string): Result {
  const card = selected(view);
  if (!card) {
    return {
      view: {
        ...view,
        message: 'Nothing selected',
      },
    };
  }
  if (key === '\r') {
    return {
      view,
      action: {
        itemId: card.id,
        kind: 'open',
      },
    };
  }
  if (key === 's') {
    return stop(view, card);
  }
  if (/^[agm]$/.test(key)) {
    return decide(view, card, key);
  }
  const label = key === 'p' ? 'push back' : 'retry';
  return {
    view: {
      ...view,
      prompt: {
        label,
        text: '',
      },
    },
  };
}

function moveTo(view: View, cursor: number): View {
  const last = Math.max(0, listed(view).length - 1);
  return {
    ...view,
    cursor: Math.min(last, Math.max(0, cursor)),
  };
}

function jump(view: View, key: string): View {
  const at = Number(key) - 1;
  return at < listed(view).length
    ? {
        ...view,
        cursor: at,
      }
    : view;
}

function nextPane(view: View, step: number): View {
  const panes = boardOf(view.pane);
  const at = panes.indexOf(view.pane);
  for (let i = 1; i < panes.length; i += 1) {
    const pane = panes[(at + step * i + panes.length) % panes.length];
    if (pane && inPane(view, pane).length > 0) {
      return {
        ...view,
        pane,
        cursor: 0,
      };
    }
  }
  return view;
}

function flip(view: View): View {
  const panes = otherBoard(view.pane);
  const pane = panes.find((p) => inPane(view, p).length > 0) ?? panes[0];
  return {
    ...view,
    cursor: 0,
    pane: pane ?? view.pane,
  };
}

function navigate(view: View, key: string): View | undefined {
  if (up.has(key) || down.has(key)) {
    return moveTo(view, view.cursor + (up.has(key) ? -1 : 1));
  }
  if (/^[1-9]$/.test(key)) {
    return jump(view, key);
  }
  if (
    [
      '\t',
      '\x1b[Z',
    ].includes(key)
  ) {
    return nextPane(view, key === '\t' ? 1 : -1);
  }
  if (key === 'f') {
    return flip(view);
  }
  if (key === '/') {
    const prompt = {
      label: 'filter',
      text: view.filter,
    };
    return {
      ...view,
      prompt,
    };
  }
  return undefined;
}

export function onKey(current: View, key: string): Result {
  const view = {
    ...current,
    message: undefined,
  };
  const action = key === '\x03' ? direct.q : undefined;
  if (action || view.prompt) {
    return action
      ? {
          action,
          view,
        }
      : inPrompt(view, key);
  }
  if (view.picker) {
    return inPicker(view, key);
  }
  if (key === 'n') {
    return startBrainstorm(view);
  }
  if (direct[key]) {
    return {
      view,
      action: direct[key],
    };
  }
  const moved = navigate(view, key);
  if (moved) {
    return {
      view: moved,
    };
  }
  return [
    '\r',
    'a',
    'g',
    'm',
    'p',
    'r',
    's',
  ].includes(key)
    ? onItem(view, key)
    : {
        view,
      };
}
