import { inPrompt } from './prompt.ts';
import type { Card, View } from './view.ts';
import { inPane, listed, panes, selected } from './view.ts';

export type Action =
  | {
      itemId: number;
      kind: 'approve' | 'open';
    }
  | {
      itemId: number;
      kind: 'push' | 'retry';
      text: string;
    }
  | {
      deleteBranch: boolean;
      itemId: number;
      kind: 'abandon';
      text: string;
    }
  | {
      kind: 'help';
    }
  | {
      kind: 'idea';
      text: string;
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

const promptKeys: Record<string, string> = {
  '/': 'filter',
  n: 'new idea',
};

const esc = String.fromCharCode(27);

const keyPattern = new RegExp(`${esc}\\[[0-9;]*[A-Za-z~]|${esc}|[\\s\\S]`, 'g');

export function splitKeys(chunk: string): string[] {
  return chunk.match(keyPattern) ?? [];
}

function stop(view: View, card: Card): Result {
  const isFinished = [
    'abandoned',
    'done',
  ].includes(card.status);
  return {
    view: isFinished
      ? {
          ...view,
          message: `#${card.id} is finished`,
        }
      : {
          ...view,
          prompt: {
            label: `Stop #${card.id}: [a]bandon?`,
            stage: 'stop',
            text: '',
          },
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
  if (key === 'a') {
    return card.status === 'waiting'
      ? {
          view,
          action: {
            itemId: card.id,
            kind: 'approve',
          },
        }
      : {
          view: {
            ...view,
            message: `#${card.id} isn't waiting on you`,
          },
        };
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
  const label = promptKeys[key];
  if (label) {
    const prompt = {
      label,
      text: label === 'filter' ? view.filter : '',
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
    'p',
    'r',
    's',
  ].includes(key)
    ? onItem(view, key)
    : {
        view,
      };
}
