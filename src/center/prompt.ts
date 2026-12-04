import type { Result } from './keys.ts';
import type { View } from './view.ts';
import { selected } from './view.ts';

const kinds: Record<string, 'push' | 'retry'> = {
  'push back': 'push',
  retry: 'retry',
};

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

function inIdea(view: View, text: string, key: string): Result {
  const closed = {
    ...view,
    prompt: undefined,
  };
  const idea = text.trim();
  if (key === '\r' && idea !== '') {
    return {
      action: {
        kind: 'idea',
        text: idea,
      },
      view: closed,
    };
  }
  if (
    [
      '\r',
      '\x1b',
    ].includes(key)
  ) {
    return {
      view: closed,
    };
  }
  const prompt = {
    label: 'new idea',
    text: typed(text, key),
  };
  return {
    view: {
      ...view,
      prompt,
    },
  };
}

export function inPrompt(view: View, key: string): Result {
  const prompt = view.prompt ?? {
    label: '',
    text: '',
  };
  if (prompt.label === 'filter') {
    return inFilter(view, key);
  }
  if (prompt.label === 'new idea') {
    return inIdea(view, prompt.text, key);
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
