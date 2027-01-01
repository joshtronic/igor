import { reviewDecision } from '../review/index.ts';
import type { Store } from '../store/index.ts';
import type { Tmux } from '../tmux/index.ts';

export function reviewFromSidebar(
  store: Store,
  itemId: number,
  igor: (...args: string[]) => string,
  tmux: Tmux,
  open: () => string,
): string {
  if (reviewDecision(store, itemId) === 'CHANGES_REQUESTED') {
    return open();
  }
  const shown = [
    igor('show', String(itemId)),
    " | sed -n '1,17p'; ",
    "printf '\\nPress any key to return'; stty -echo -icanon; ",
    'dd bs=1 count=1 >/dev/null 2>&1',
  ].join('');
  const popup = tmux([
    'display-popup',
    '-E',
    '-T',
    ` #${itemId} GitHub review `,
    '-w',
    '90',
    '-h',
    '24',
    shown,
  ]);
  return popup.ok ? `#${itemId} review details` : popup.out;
}
