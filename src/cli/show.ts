import type { ItemState } from '../item/index.ts';
import { childrenOf, itemState, partOf } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event, Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

function described(e: Event): string {
  const d = isRecord(e.data) ? e.data : {};
  const detail: Record<string, string> = {
    'artifact.settled': `${d.step}`,
    'item.abandoned': `${d.reason}`,
    'item.after': `#${d.after}`,
    'item.moved': `${d.from} → ${d.to} (${d.outcome})`,
    'item.restored': `at ${d.step}`,
    'item.retried': `${d.reason}`,
    'item.shelved': `${d.reason}`,
    'pushback.opened': `#${d.pushbackId} at ${d.step}: ${d.note}`,
    'pushback.resolved': `#${d.pushbackId}`,
    'run.recorded': `${d.step}`,
    'run.started': `${d.step}`,
  };
  return `  ${e.createdAt}  ${e.type}  ${detail[e.type] ?? ''}`.trimEnd();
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

function familyLines(s: Store, w: Workflow, item: ItemState): string[] {
  const family = item.family;
  if (family) {
    return [
      `${partOf(family)} of #${family.parent}`,
    ];
  }
  return childrenOf(s, w, item.id).map(
    (c) =>
      `${c.family ? partOf(c.family) : ''} #${c.id} ${c.title} · at ${c.step}`,
  );
}

export function showItem(s: Store, w: Workflow, id: number): string {
  const item = itemState(s, w, id);
  const holder = holderOf(item);
  return [
    `#${item.id} ${item.title}`,
    `at ${item.step} · ${holder}`,
    ...(item.after === null
      ? []
      : [
          `after #${item.after}`,
        ]),
    ...familyLines(s, w, item),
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
    ...s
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
