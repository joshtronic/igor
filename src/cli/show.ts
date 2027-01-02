import type { ItemState } from '../item/index.ts';
import { childrenOf, itemState, partOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { age, reviewDecision, reviewStartedAt } from '../review/index.ts';
import type { Event, Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

function described(event: Event): string {
  const data = isRecord(event.data) ? event.data : {};
  const detail: Record<string, string> = {
    'artifact.settled': `${data.step}`,
    'item.abandoned': `${data.reason}`,
    'item.after': `#${data.after}`,
    'item.moved': `${data.from} → ${data.to} (${data.outcome})`,
    'item.restored': `at ${data.step}`,
    'item.retried': `${data.reason}`,
    'item.shelved': `${data.reason}`,
    'project.warned': `${data.warning}`,
    'pushback.opened': `#${data.pushbackId} at ${data.step}: ${data.note}`,
    'pushback.resolved': `#${data.pushbackId}`,
    'run.interrupted': `${data.step}`,
    'run.recorded': `${data.step}`,
    'run.started': `${data.step}`,
  };
  const what = detail[event.type] ?? '';
  return `  ${event.createdAt}  ${event.type}  ${what}`.trimEnd();
}

function indented(value: unknown): string[] {
  return JSON.stringify(value, null, 2)
    .split('\n')
    .map((l) => `    ${l}`);
}

function holderOf(item: ItemState): string {
  if (item.shelved !== null) {
    return 'shelved';
  }
  if (item.with?.type === 'ready') {
    return 'waiting for go';
  }
  if (item.with) {
    return `with ${item.with.type === 'igor' ? 'Igor' : item.with.type}`;
  }
  return item.abandoned === null ? 'finished' : 'abandoned';
}

function stopped(item: ItemState): string[] {
  const why = item.abandoned ?? item.shelved;
  return why === null
    ? []
    : [
        `${holderOf(item)}: ${why}`,
      ];
}

function prLines(store: Store, item: ItemState): string[] {
  const pr = item.artifacts.pr;
  if (!isRecord(pr) || typeof pr.url !== 'string') {
    return [];
  }
  const lines = [
    `GitHub PR: ${pr.url}`,
  ];
  if (item.step !== 'review') {
    return lines;
  }
  const decision = reviewDecision(store, item.id);
  const status =
    decision === 'APPROVED'
      ? 'approved'
      : decision === 'CHANGES_REQUESTED'
        ? 'changes requested'
        : 'waiting for review';
  return [
    ...lines,
    `GitHub review: ${status}`,
    `Waiting: ${age(reviewStartedAt(store, item.id), new Date())}`,
  ];
}

function familyLines(
  store: Store,
  workflow: Workflow,
  item: ItemState,
): string[] {
  const family = item.family;
  if (family) {
    return [
      `${partOf(family)} of #${family.parent}`,
    ];
  }
  return childrenOf(store, workflow, item.id).map(
    (c) =>
      `${c.family ? partOf(c.family) : ''} #${c.id} ${c.title} · at ${c.step}`,
  );
}

export function showItem(store: Store, workflow: Workflow, id: number): string {
  const item = itemState(store, workflow, id);
  const holder = holderOf(item);
  return [
    `#${item.id} ${item.title}`,
    `at ${item.step} · ${holder}`,
    ...(item.after === null
      ? []
      : [
          `after #${item.after}`,
        ]),
    ...familyLines(store, workflow, item),
    ...prLines(store, item),
    ...stopped(item),
    ...(item.stuck
      ? [
          `stuck: ${item.stuck}`,
        ]
      : []),
    ...(item.bounced
      ? [
          `${item.bounced.step} failed: ${item.bounced.reason}`,
        ]
      : []),
    ...item.openPushbacks.map(
      (p) => `open pushback #${p.id} at ${p.step}: ${p.note}`,
    ),
    '',
    'history',
    ...store
      .events({
        itemId: id,
      })
      .map(described),
    '',
    'artifacts',
    ...Object.entries(item.artifacts).flatMap(([name, value]) => [
      `  ${name}`,
      ...indented(value),
    ]),
  ].join('\n');
}
