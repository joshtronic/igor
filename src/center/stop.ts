import type { Result } from './keys.ts';
import type { Card, View } from './view.ts';
import { selected } from './view.ts';

type Prompt = NonNullable<View['prompt']>;

function asking(view: View, prompt: Prompt): Result {
  return {
    view: {
      ...view,
      prompt,
    },
  };
}

function restoreLabel(card: Card): string {
  const at = card.restoresAt;
  return at && at !== card.step
    ? `Restore #${card.id}? The branch is gone, so it restarts at ${at}. (y/N)`
    : `Restore #${card.id}? (y/N)`;
}

function stopLabel(card: Card): string {
  return card.status === 'shelved'
    ? `#${card.id} is shelved: [r]esume or [a]bandon?`
    : `Stop #${card.id}: [s]helve or [a]bandon?`;
}

export function stop(view: View, card: Card): Result {
  if (card.status === 'done') {
    return {
      view: {
        ...view,
        message: `#${card.id} is finished`,
      },
    };
  }
  return asking(
    view,
    card.status === 'abandoned'
      ? {
          label: restoreLabel(card),
          stage: 'restore',
          text: '',
        }
      : {
          label: stopLabel(card),
          stage: 'stop',
          text: '',
        },
  );
}

export function typed(text: string, key: string): string {
  if (key === '\x7f') {
    return text.slice(0, -1);
  }
  return key.length === 1 && key >= ' ' ? `${text}${key}` : text;
}

function reasonFor(stage: 'reason' | 'shelve', id: number): Prompt {
  const verb = stage === 'reason' ? 'Abandon' : 'Shelve';
  return {
    stage,
    label: `${verb} #${id}, reason`,
    text: '',
  };
}

function inReason(view: View, prompt: Prompt, id: number, key: string): Result {
  const reason = prompt.text.trim();
  if (key !== '\r') {
    return asking(view, {
      ...prompt,
      text: typed(prompt.text, key),
    });
  }
  if (reason === '') {
    return asking(view, prompt);
  }
  if (prompt.stage === 'shelve') {
    return {
      action: {
        itemId: id,
        kind: 'shelve',
        text: reason,
      },
      view: {
        ...view,
        prompt: undefined,
      },
    };
  }
  return asking(view, {
    reason,
    label: 'Delete the branch? (y/N)',
    stage: 'delete',
    text: '',
  });
}

function choose(view: View, card: Card | undefined, key: string): Result {
  const id = card?.id ?? 0;
  const isShelved = card?.status === 'shelved';
  if (key === 'a') {
    return asking(view, reasonFor('reason', id));
  }
  if (key === 's' && !isShelved) {
    return asking(view, reasonFor('shelve', id));
  }
  return {
    action:
      key === 'r' && isShelved
        ? {
            itemId: id,
            kind: 'resume',
          }
        : undefined,
    view: {
      ...view,
      prompt: undefined,
    },
  };
}

export function inStop(view: View, prompt: Prompt, key: string): Result {
  const closed = {
    ...view,
    prompt: undefined,
  };
  const card = selected(view);
  const id = card?.id ?? 0;
  if (key === '\x1b') {
    return {
      view: closed,
    };
  }
  if (
    [
      'reason',
      'shelve',
    ].includes(prompt.stage ?? '')
  ) {
    return inReason(view, prompt, id, key);
  }
  if (prompt.stage === 'delete') {
    return {
      action: {
        deleteBranch: key === 'y',
        itemId: id,
        kind: 'abandon',
        text: prompt.reason ?? '',
      },
      view: closed,
    };
  }
  if (prompt.stage === 'restore') {
    return {
      action:
        key === 'y'
          ? {
              itemId: id,
              kind: 'restore',
            }
          : undefined,
      view: closed,
    };
  }
  return choose(view, card, key);
}
