import type { Result } from './keys.ts';
import type { Choice, View } from './view.ts';
import { selected } from './view.ts';

const steps: Record<string, number> = {
  '\x1b[A': -1,
  '\x1b[B': 1,
  j: 1,
  k: -1,
};

export function choices(view: View): Choice[] {
  return (view.projects ?? []).toSorted((a, b) => a.name.localeCompare(b.name));
}

export function pickerKeys(view: View): string {
  return `j/k move · 1-${choices(view).length} jump · ⏎ start · esc cancel`;
}

function startAt(view: View, list: Choice[]): number {
  const name = selected(view)?.project;
  const byCard = list.findIndex((c) => c.name === name);
  return Math.max(
    0,
    byCard >= 0 ? byCard : list.findIndex((c) => c.id === view.home),
  );
}

export function startBrainstorm(view: View): Result {
  const list = choices(view);
  const [only] = list;
  if (!only) {
    return {
      view: {
        ...view,
        message: 'run igor init in a repo to brainstorm there',
      },
    };
  }
  if (list.length === 1) {
    return {
      view,
      action: {
        kind: 'brainstorm',
        projectId: only.id,
      },
    };
  }
  return {
    view: {
      ...view,
      picker: {
        cursor: startAt(view, list),
        typed: '',
      },
    },
  };
}

function isListed(typed: string, count: number): boolean {
  const at = Number(typed);
  return at >= 1 && at <= count;
}

type Picker = NonNullable<View['picker']>;

function numbered(
  cursor: number,
  digit: string,
  typed: string,
  count: number,
): Picker {
  for (const tried of [
    typed + digit,
    digit,
  ]) {
    if (isListed(tried, count)) {
      return {
        cursor: Number(tried) - 1,
        typed: tried,
      };
    }
  }
  return {
    cursor,
    typed: '',
  };
}

export function inPicker(view: View, key: string): Result {
  const { cursor, typed } = view.picker ?? {
    cursor: 0,
    typed: '',
  };
  const list = choices(view);
  const closed = {
    ...view,
    picker: undefined,
  };
  const choice = list[cursor];
  if (key === '\r' && choice) {
    return {
      action: {
        kind: 'brainstorm',
        projectId: choice.id,
      },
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
  const step = steps[key] ?? 0;
  const picker = /^[0-9]$/.test(key)
    ? numbered(cursor, key, typed, list.length)
    : {
        cursor: Math.min(list.length - 1, Math.max(0, cursor + step)),
        typed: '',
      };
  return {
    view: {
      ...view,
      picker,
    },
  };
}
