export type Status = 'abandoned' | 'done' | 'stuck' | 'waiting' | 'working';

export type Pane = 'now' | 'done' | 'score';

export const panes: Pane[] = [
  'now',
  'done',
  'score',
];

export type Card = {
  added: number;
  detail: string[];
  id: number;
  note: string;
  project: string;
  removed: number;
  since: string;
  status: Status;
  step: string;
  steps: string[];
  tier: string;
  title: string;
};

export type View = {
  cards: Card[];
  cursor: number;
  filter: string;
  frame: number;
  instance: string;
  pane: Pane;
  stats: string;
  message?: string;
  prompt?: {
    label: string;
    text: string;
    reason?: string;
    stage?: 'delete' | 'reason' | 'stop';
  };
};

function shown(view: View): Card[] {
  return view.cards.filter((c) => c.project.includes(view.filter));
}

export function inbox(view: View): Card[] {
  const cards = shown(view);
  return [
    ...cards.filter((c) => c.status === 'stuck'),
    ...cards.filter((c) => c.status === 'waiting'),
  ];
}

export function running(view: View): Card[] {
  return shown(view).filter((c) => c.status === 'working');
}

export function finished(view: View): Card[] {
  return shown(view).filter((c) =>
    [
      'abandoned',
      'done',
    ].includes(c.status),
  );
}

export function listed(view: View): Card[] {
  if (view.pane === 'now') {
    return [
      ...inbox(view),
      ...running(view),
    ];
  }
  return view.pane === 'done' ? finished(view) : [];
}

export function selected(view: View): Card | undefined {
  return listed(view)[view.cursor];
}
