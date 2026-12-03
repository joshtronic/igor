import { sections, type View, visibleRows } from './view.ts';

export type Action =
  | { itemId: number; kind: 'approve' | 'show' }
  | { itemId: number; kind: 'push' | 'retry'; text: string }
  | { kind: 'quit' };

type Result = { view: View; action?: Action };

const up = new Set(['k', '\x1b[A']);

const down = new Set(['j', '\x1b[B']);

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
    return { view: { ...view, cursor: 0, filter: '', prompt: undefined } };
  }
  if (key === '\r') {
    return { view: { ...view, prompt: undefined } };
  }
  const filter = typed(view.filter, key);
  return {
    view: {
      ...view,
      filter,
      cursor: 0,
      prompt: { label: 'filter', text: filter },
    },
  };
}

function inPrompt(view: View, key: string): Result {
  const prompt = view.prompt ?? { label: '', text: '' };
  if (prompt.label === 'filter') {
    return inFilter(view, key);
  }
  const closed = { ...view, prompt: undefined };
  const kind = kinds[prompt.label];
  const selected = visibleRows(view)[view.cursor];
  if (key === '\r' && kind && selected) {
    return {
      action: { kind, itemId: selected.id, text: prompt.text },
      view: closed,
    };
  }
  if (['\x1b', '\r'].includes(key)) {
    return { view: closed };
  }
  return {
    view: { ...view, prompt: { ...prompt, text: typed(prompt.text, key) } },
  };
}

function onItem(view: View, key: string): Result {
  const selected = visibleRows(view)[view.cursor];
  if (!selected) {
    return { view: { ...view, message: 'Nothing selected' } };
  }
  if (key === '\r') {
    return {
      action: { itemId: selected.id, kind: 'show' },
      view: { ...view, detail: selected.id },
    };
  }
  if (key === 'a') {
    return selected.isWaitingOnOperator
      ? { view, action: { itemId: selected.id, kind: 'approve' } }
      : { view: { ...view, message: `#${selected.id} isn't waiting on you` } };
  }
  const label = key === 'p' ? 'push back' : 'retry';
  return { view: { ...view, prompt: { label, text: '' } } };
}

function move(view: View, step: number): View {
  const last = Math.max(0, visibleRows(view).length - 1);
  return { ...view, cursor: Math.min(last, Math.max(0, view.cursor + step)) };
}

function nextSection(view: View): View {
  const at = sections.indexOf(view.section);
  const section = sections[(at + 1) % sections.length] ?? 'inbox';
  return { ...view, section, cursor: 0 };
}

export function onKey(current: View, key: string): Result {
  const view = { ...current, message: undefined };
  if (view.prompt) {
    return inPrompt(view, key);
  }
  if (view.detail !== undefined) {
    return ['q', '\x1b'].includes(key)
      ? { view: { ...view, detail: undefined } }
      : { view };
  }
  if (up.has(key) || down.has(key)) {
    return { view: move(view, up.has(key) ? -1 : 1) };
  }
  if (key === '\t') {
    return { view: nextSection(view) };
  }
  if (key === '/') {
    return {
      view: { ...view, prompt: { label: 'filter', text: view.filter } },
    };
  }
  if (key === 'q') {
    return { view, action: { kind: 'quit' } };
  }
  return ['\r', 'a', 'p', 'r'].includes(key) ? onItem(view, key) : { view };
}

const esc = String.fromCharCode(27);

const keyPattern = new RegExp(`${esc}\\[[0-9;]*[A-Za-z~]|${esc}|[\\s\\S]`, 'g');

export function splitKeys(chunk: string): string[] {
  return chunk.match(keyPattern) ?? [];
}
