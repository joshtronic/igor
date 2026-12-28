import { existsSync, readFileSync } from 'node:fs';
import type { RunResult } from '../engine/index.ts';
import type { ItemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import { recorded, runsAt, runsOf } from './record.ts';
import type { Ctx, Worked } from './types.ts';

const tailLines = 40;

function tail(text: string): string {
  return text.trimEnd().split('\n').slice(-tailLines).join('\n');
}

function gateNotes(item: ItemState): string[] {
  const gates = item.artifacts.gates;
  const failing = (Array.isArray(gates) ? gates : [])
    .filter(isRecord)
    .filter((g) => g.ok !== true);
  if (item.step !== 'build' || failing.length === 0) {
    return [];
  }
  return [
    '',
    'The gates failed on your last build:',
    ...failing.flatMap((g) => {
      const log = String(g.log ?? '');
      const out = existsSync(log) ? tail(readFileSync(log, 'utf8')) : '';
      return [
        `- ${String(g.name)} (exit ${String(g.exitCode)}):`,
        out,
      ];
    }),
  ];
}

function gradeNotes(item: ItemState): string[] {
  const graded = isRecord(item.artifacts.grade) ? item.artifacts.grade : {};
  const lenses = Array.isArray(graded.lenses) ? graded.lenses : [];
  if (
    item.step !== 'build'
    || graded.grade === undefined
    || graded.grade === 'A'
  ) {
    return [];
  }
  return [
    '',
    `The reviewers graded your last build ${String(graded.grade)}. `
      + 'Fix what they found:',
    ...lenses
      .filter(isRecord)
      .flatMap((lens) =>
        (Array.isArray(lens.notes) ? lens.notes : [])
          .filter(isRecord)
          .map(
            (n) =>
              `- ${String(lens.lens)}, ${String(n.file)}:${String(n.line)}: `
              + String(n.note),
          ),
      ),
  ];
}

function hookNote(store: Store, item: ItemState): string[] {
  const last = runsAt(store, item).at(-1);
  if (last?.outcome !== 'hook_failed') {
    return [];
  }
  return [
    '',
    "The repo's commit hooks refused your last build:",
    String(last.reason ?? ''),
  ];
}

function conflictNote(store: Store, item: ItemState): string[] {
  const conflicts = runsOf(store, item.id, 'gates').at(-1)?.conflicts;
  if (item.step !== 'build' || !isRecord(conflicts)) {
    return [];
  }
  const base = String(conflicts.base);
  const files = Array.isArray(conflicts.files) ? conflicts.files : [];
  return [
    '',
    `Igor started merging origin/${base} into this branch.`,
    `These files conflict with ${base}: ${files.join(', ')}`,
    'Each holds conflict markers (<<<<<<< and >>>>>>>). Resolve every one,',
    'keeping what both sides meant. Igor commits the merge with your work,',
    "and your commit message becomes the merge commit's message.",
  ];
}

export function failureNotes(store: Store, item: ItemState): string[] {
  return [
    ...gateNotes(item),
    ...gradeNotes(item),
    ...hookNote(store, item),
    ...conflictNote(store, item),
  ];
}

export function hookFailed(ctx: Ctx, ran: RunResult, out: string): Worked {
  const isRepeat =
    runsAt(ctx.deps.store, ctx.item).at(-1)?.outcome === 'hook_failed';
  const reason = isRepeat
    ? `the commit hooks failed twice in a row: ${tail(out)}`
    : tail(out);
  return recorded(ctx, {
    reason,
    log: ran.log,
    ok: false,
    outcome: 'hook_failed',
    ...(isRepeat
      ? {}
      : {
          waitUntil: ctx.now.toISOString(),
        }),
  });
}
