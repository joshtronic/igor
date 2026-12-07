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

type Prompt = NonNullable<View['prompt']>;

function asking(view: View, prompt: Prompt): Result {
  return {
    view: {
      ...view,
      prompt,
    },
  };
}

function inReason(view: View, prompt: Prompt, id: number, key: string): Result {
  const reason = prompt.text.trim();
  if (key === '\r' && reason !== '') {
    return asking(view, {
      reason,
      label: 'Delete the branch? (y/N)',
      stage: 'delete',
      text: '',
    });
  }
  if (key === '\r') {
    return asking(view, prompt);
  }
  return asking(view, {
    ...prompt,
    label: `Abandon #${id}, reason`,
    text: typed(prompt.text, key),
  });
}

function inStop(view: View, prompt: Prompt, key: string): Result {
  const closed = {
    ...view,
    prompt: undefined,
  };
  const id = selected(view)?.id ?? 0;
  if (key === '\x1b') {
    return {
      view: closed,
    };
  }
  if (prompt.stage === 'reason') {
    return inReason(view, prompt, id, key);
  }
  if (prompt.stage === 'delete') {
    const action = {
      deleteBranch: key === 'y',
      itemId: id,
      kind: 'abandon' as const,
      text: prompt.reason ?? '',
    };
    return {
      action,
      view: closed,
    };
  }
  return key === 'a'
    ? asking(view, {
        label: `Abandon #${id}, reason`,
        stage: 'reason',
        text: '',
      })
    : {
        view: closed,
      };
}

export function inPrompt(view: View, key: string): Result {
  const prompt = view.prompt ?? {
    label: '',
    text: '',
  };
  if (prompt.stage) {
    return inStop(view, prompt, key);
  }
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
