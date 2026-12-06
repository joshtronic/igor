import { expect, test } from 'bun:test';
import { createItem, move } from '../item/index.ts';
import type { Store } from '../store/index.ts';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Dashboard } from './dashboard.ts';
import { dashboardOf, renderDashboard } from './dashboard.ts';
import { plain } from './spans.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function now(): Date {
  return new Date(Date.now() + 1000);
}

test('projects count what needs you, what runs and what shipped', () => {
  const s = scratch.store();
  const waiting = createItem(s, scratch.projectId(), 'Waits on me');
  move(s, w, waiting, 'success');
  createItem(s, scratch.projectId(), 'Still shaping');
  expect(dashboardOf(s, w, now()).projects).toEqual([
    {
      doneThisWeek: 0,
      name: 'igor',
      needsYou: 1,
      running: 1,
    },
  ]);
});

function approved(): Store {
  const s = scratch.store();
  const id = createItem(s, scratch.projectId(), 'Dark mode');
  move(s, w, id, 'success');
  move(s, w, id, 'approve');
  return s;
}

test('the week counts approvals, retries, pushbacks and stuck items', () => {
  expect(dashboardOf(approved(), w, now()).week).toEqual({
    approved: 1,
    pushbacks: 0,
    retried: 0,
    shipped: 0,
    stuck: 0,
  });
});

test('events older than a week are not counted', () => {
  const later = new Date(Date.now() + 8 * 24 * 3600 * 1000);
  expect(dashboardOf(approved(), w, later).week.approved).toBe(0);
});

test('the selected item is carried as a card', () => {
  const s = scratch.store();
  const id = createItem(s, scratch.projectId(), 'Dark mode');
  expect(dashboardOf(s, w, now(), id).selected?.title).toBe('Dark mode');
  expect(dashboardOf(s, w, now()).selected).toBeUndefined();
});

const sample: Dashboard = {
  projects: [
    {
      doneThisWeek: 4,
      name: 'igor',
      needsYou: 1,
      running: 2,
    },
  ],
  week: {
    approved: 3,
    pushbacks: 2,
    retried: 1,
    shipped: 4,
    stuck: 0,
  },
};

test('the dashboard shows projects, the week and the selection', () => {
  const text = renderDashboard(sample, 80, 20).map(plain).join('\n');
  expect(text).toContain('Projects');
  expect(text).toContain('igor');
  expect(text).toContain('needs you 1 · running 2 · done 4 this week');
  expect(text).toContain('approved 3 · shipped 4 · retried 1');
  expect(text).toContain('pushbacks 2 · stuck 0');
  expect(text).toContain('Nothing selected');
});

test('every dashboard line fits the width', () => {
  const lines = renderDashboard(sample, 40, 12);
  expect(lines).toHaveLength(12);
  expect(lines.every((l) => plain(l).length <= 40)).toBe(true);
});

test('with no projects the dashboard says how to add one', () => {
  const empty = renderDashboard(
    {
      ...sample,
      projects: [],
    },
    80,
    20,
  );
  expect(empty.map(plain).join('\n')).toContain('run igor init in a repo');
});

test('a selected item gets its own box with its title', () => {
  const s = scratch.store();
  const id = createItem(s, scratch.projectId(), 'Dark mode');
  const text = renderDashboard(dashboardOf(s, w, now(), id), 80, 20)
    .map(plain)
    .join('\n');
  expect(text).toContain(`#${id} Dark mode`);
  expect(text).not.toContain('Nothing selected');
});

test('an item shipped this week counts for its project', () => {
  const s = scratch.store();
  const id = createItem(s, scratch.projectId(), 'Dark mode');
  for (const outcome of [
    'success',
    'approve',
    'success',
    'success',
    'success',
    'success',
    'approve',
    'success',
  ] as const) {
    move(s, w, id, outcome);
  }
  const d = dashboardOf(s, w, now());
  expect(d.projects[0]?.doneThisWeek).toBe(1);
  expect(d.week.shipped).toBe(1);
});
