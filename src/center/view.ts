export const statuses = [
  'abandoned',
  'checking',
  'done',
  'queued',
  'ready',
  'shelved',
  'stuck',
  'waiting',
  'working',
] as const;

export type Status = (typeof statuses)[number];

export type Pane = 'needs' | 'backlog' | 'working' | 'shelved' | 'finished';

const overview: Pane[] = [
  'needs',
  'backlog',
  'working',
];

const archive: Pane[] = [
  'shelved',
  'finished',
];

export function boardOf(pane: Pane): Pane[] {
  return archive.includes(pane) ? archive : overview;
}

export function otherBoard(pane: Pane): Pane[] {
  return archive.includes(pane) ? overview : archive;
}

export const paneTitles: Record<Pane, string> = {
  backlog: 'Backlog',
  finished: 'Finished',
  needs: 'Needs you',
  shelved: 'Shelved',
  working: 'Working',
};

export const emptyPanes: Record<Pane, string> = {
  backlog: 'The backlog is empty.',
  finished: 'Nothing finished yet.',
  needs: 'All clear.',
  shelved: 'Nothing shelved.',
  working: 'Nothing working.',
};

const order: Record<Pane, Status[]> = {
  backlog: [
    'ready',
  ],
  finished: [],
  needs: [
    'stuck',
    'waiting',
  ],
  shelved: [
    'shelved',
  ],
  working: [
    'working',
    'checking',
    'queued',
  ],
};

export type Card = {
  at: string;
  id: number;
  note: string;
  project: string;
  since: string;
  status: Status;
  step: string;
  steps: string[];
  tier: string;
  title: string;
  restoresAt?: string;
};

export type Choice = {
  id: number;
  name: string;
};

export type View = {
  cards: Card[];
  cursor: number;
  filter: string;
  frame: number;
  instance: string;
  pane: Pane;
  stats: string;
  home?: number;
  isWorkerUp?: boolean;
  message?: string;
  picker?: {
    cursor: number;
    typed: string;
  };
  projects?: Choice[];
  prompt?: {
    label: string;
    text: string;
    reason?: string;
    stage?: 'delete' | 'reason' | 'restore' | 'shelve' | 'stop';
  };
};

function shown(view: View): Card[] {
  return view.cards.filter((c) => c.project.includes(view.filter));
}

function isFinished(card: Card): boolean {
  return [
    'abandoned',
    'done',
  ].includes(card.status);
}

export function inPane(view: View, pane: Pane): Card[] {
  const cards = shown(view);
  if (pane === 'finished') {
    return cards
      .filter(isFinished)
      .toSorted((a, b) => b.at.localeCompare(a.at));
  }
  return order[pane].flatMap((status) =>
    cards.filter((c) => c.status === status),
  );
}

export function listed(view: View): Card[] {
  return inPane(view, view.pane);
}

export function selected(view: View): Card | undefined {
  return listed(view)[view.cursor];
}

const projectCap = 12;

export function projectColumn(view: View): number {
  const names = new Set(view.cards.map((c) => c.project));
  if (names.size < 2) {
    return 0;
  }
  return Math.min(
    projectCap,
    Math.max(
      ...[
        ...names,
      ].map((n) => n.length),
    ),
  );
}
