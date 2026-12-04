import type { View } from './view.ts';
import { listed, panes, selected } from './view.ts';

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
      kind: 'quit';
    };

type Result = {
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

const kinds: Record<string, 'push' | 'retry'> = {
  'push back': 'push',
  retry: 'retry',
};

const esc = String.fromCharCode(27);

const keyPattern = new RegExp(`${esc}\\[[0-9;]*[A-Za-z~]|${esc}|[\\s\\S]`, 'g');

export function splitKeys(chunk: string): string[] {
  return chunk.match(keyPattern) ?? [];
}

function typed(text: string, key: string): string {
  if (key === '\x7f') {
    return text.slice(0, -1);
  }
  return key.length === 1 && key >= ' ' ? `${text}${key}` : text;
}

function inFilter(view: View, key: string): Result {
  if (key === '\x1b') {
    return {
      view: {
        ...view,
        cursor: 0,
        filter: '',
        prompt: undefined,
      },
    };
  }
  if (key === '\r') {
    return {
      view: {
        ...view,
        prompt: undefined,
      },
    };
  }
  const filter = typed(view.filter, key);
  const prompt = {
    label: 'filter',
    text: filter,
  };
  return {
    view: {
      ...view,
      filter,
      prompt,
      cursor: 0,
    },
  };
}

function inPrompt(view: View, key: string): Result {
  const prompt = view.prompt ?? {
    label: '',
    text: '',
  };
  if (prompt.label === 'filter') {
    return inFilter(view, key);
  }
  const closed = {
    ...view,
    prompt: undefined,
  };
  const kind = kinds[prompt.label];
  const card = selected(view);
  if (key === '\r' && kind && card) {
    const action = {
      kind,
      itemId: card.id,
      text: prompt.text,
    };
    return {
      action,
      view: closed,
    };
  }
  if (
    [
      '\x1b',
      '\r',
    ].includes(key)
  ) {
    return {
      view: closed,
    };
  }
  const text = typed(prompt.text, key);
  return {
    view: {
      ...view,
      prompt: {
        ...prompt,
        text,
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

function nextPane(view: View): View {
  const pane = panes[(panes.indexOf(view.pane) + 1) % panes.length] ?? 'now';
  return {
    ...view,
    pane,
    cursor: 0,
  };
}

export function onKey(current: View, key: string): Result {
  const view = {
    ...current,
    message: undefined,
  };
  if (key === '\x03' || (key === 'q' && !view.prompt)) {
    return {
      view,
      action: {
        kind: 'quit',
      },
    };
  }
  if (view.prompt) {
    return inPrompt(view, key);
  }
  if (up.has(key) || down.has(key)) {
    return {
      view: moveTo(view, view.cursor + (up.has(key) ? -1 : 1)),
    };
  }
  if (/^[1-9]$/.test(key)) {
    return {
      view: jump(view, key),
    };
  }
  if (key === '\t') {
    return {
      view: nextPane(view),
    };
  }
  if (key === '/') {
    const prompt = {
      label: 'filter',
      text: view.filter,
    };
    return {
      view: {
        ...view,
        prompt,
      },
    };
  }
  return [
    '\r',
    'a',
    'p',
    'r',
  ].includes(key)
    ? onItem(view, key)
    : {
        view,
      };
}
