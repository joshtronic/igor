import { isRecord } from '../json/index.ts';
import type { Event, Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { mainLines, mainTitle } from './main-pane.ts';
import { box } from './render.ts';
import type { Line } from './spans.ts';
import { fit, span } from './spans.ts';
import { cardOf } from './store-source.ts';
import type { Card } from './view.ts';

export type ProjectLine = {
  doneThisWeek: number;
  name: string;
  needsYou: number;
  running: number;
};

export type Week = {
  approved: number;
  pushbacks: number;
  retried: number;
  shipped: number;
  stuck: number;
};

export type Dashboard = {
  projects: ProjectLine[];
  week: Week;
  selected?: Card;
};

const weekMs = 7 * 24 * 3600 * 1000;

function field(e: Event, key: string): unknown {
  return isRecord(e.data) ? e.data[key] : undefined;
}

function weekOf(recent: Event[], cards: Card[]): Week {
  const moved = recent.filter((e) => e.type === 'item.moved');
  return {
    approved: moved.filter((e) => field(e, 'outcome') === 'approve').length,
    pushbacks: recent.filter((e) => e.type === 'pushback.opened').length,
    retried: recent.filter((e) => e.type === 'item.retried').length,
    shipped: moved.filter((e) => field(e, 'to') === 'done').length,
    stuck: cards.filter((c) => c.status === 'stuck').length,
  };
}

export function dashboardOf(
  s: Store,
  w: Workflow,
  now: Date,
  selectedId?: number,
): Dashboard {
  const since = now.getTime() - weekMs;
  const recent = s.events().filter((e) => Date.parse(e.createdAt) >= since);
  const items = s.items();
  const cards = items.map((i) => cardOf(s, w, i.id, now));
  const shipped = recent.filter(
    (e) => e.type === 'item.moved' && field(e, 'to') === 'done',
  );
  const projects = s.projects().map((p) => {
    const ids = new Set(
      items.filter((i) => i.projectId === p.id).map((i) => i.id),
    );
    const mine = cards.filter((c) => ids.has(c.id));
    return {
      doneThisWeek: shipped.filter((e) => ids.has(e.itemId)).length,
      name: p.name,
      needsYou: mine.filter((c) =>
        [
          'stuck',
          'waiting',
        ].includes(c.status),
      ).length,
      running: mine.filter((c) => c.status === 'working').length,
    };
  });
  const selected = cards.find((c) => c.id === selectedId);
  return {
    projects,
    selected,
    week: weekOf(recent, cards),
  };
}

function projectLines(projects: ProjectLine[]): Line[] {
  if (projects.length === 0) {
    return [
      [
        span(' No projects yet: run igor init in a repo.', 'dim'),
      ],
    ];
  }
  return projects.map((p) => [
    span(` ${p.name}`, 'bold'),
    span(
      [
        `  needs you ${p.needsYou}`,
        `running ${p.running}`,
        `done ${p.doneThisWeek} this week`,
      ].join(' · '),
      'dim',
    ),
  ]);
}

function weekLines(week: Week): Line[] {
  return [
    [
      span(
        [
          ` approved ${week.approved}`,
          `shipped ${week.shipped}`,
          `retried ${week.retried}`,
        ].join(' · '),
      ),
    ],
    [
      span(` pushbacks ${week.pushbacks} · stuck ${week.stuck}`),
    ],
  ];
}

export function renderDashboard(
  d: Dashboard,
  cols: number,
  rows: number,
): Line[] {
  const projects = projectLines(d.projects);
  const top = [
    ...box('Projects', projects, cols, projects.length + 2),
    ...box('This week', weekLines(d.week), cols, 4),
  ];
  const height = Math.max(3, rows - top.length);
  const chosen = d.selected
    ? mainLines(d.selected, height - 2)
    : [
        [
          span(' Nothing selected', 'dim'),
        ],
      ];
  const title = d.selected ? mainTitle(d.selected) : 'Selected';
  return [
    ...top,
    ...box(title, chosen, cols, height),
  ]
    .slice(0, rows)
    .map((l) => fit(l, cols));
}
