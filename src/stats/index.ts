import type { Event } from '../store/index.ts';
import type { ModelTally, Tally, Wait } from './tally.ts';
import { isSentBack, spentOn, tallyOf } from './tally.ts';

const dayMs = 24 * 60 * 60 * 1_000;

function count(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function plural(value: number, word: string): string {
  return `${count(value)} ${word}${value === 1 ? '' : 's'}`;
}

function percent(part: number, whole: number): string {
  return `${Math.round((part / whole) * 100)}%`;
}

export function duration(seconds: number): string {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function averageOf(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function mergedLines(all: Event[], merged: number[]): string[] {
  if (merged.length === 0) {
    return [
      'Nothing merged',
    ];
  }
  const first = merged.filter((id) => !isSentBack(all, id)).length;
  const spent = merged.map((id) => spentOn(all, id));
  const builds = averageOf(spent.map((s) => s.builds));
  const tokens = averageOf(spent.map((s) => s.tokens));
  const seconds = averageOf(spent.map((s) => s.seconds));
  return [
    `First pass: ${first} of ${merged.length} merged with nothing sent back `
      + `(${percent(first, merged.length)})`,
    `Per merged item: ${builds.toFixed(1)} builds · ${count(tokens)} tokens · `
      + `${duration(seconds)} of runs`,
  ];
}

function backLine(backs: Record<string, number>): string {
  const sorted = Object.entries(backs).toSorted(([, a], [, b]) => b - a);
  const total = sorted.reduce((sum, [, n]) => sum + n, 0);
  if (total === 0) {
    return 'Nothing sent back';
  }
  const parts = sorted.map(([by, n]) => `${by} ${n}`).join(', ');
  return `Sent back ${plural(total, 'time')}: ${parts}`;
}

function waitLine(waits: Wait[]): string {
  const sorted = waits.toSorted((a, b) => a.seconds - b.seconds);
  const longest = sorted.at(-1);
  if (!longest) {
    return 'Nothing waited on you';
  }
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? longest;
  return (
    `Waiting on you: ${plural(waits.length, 'wait')}, `
    + `median ${duration(median.seconds)}, longest ${duration(longest.seconds)}`
    + ` (#${longest.itemId} at ${longest.from})`
  );
}

function modelLine(
  entry: [
    string,
    ModelTally,
  ],
): string {
  const [key, model] = entry;
  return (
    `  ${key}: ${plural(model.runs, 'run')}, ${model.succeeded} succeeded, `
    + `${count(model.tokens / model.runs)} tokens and `
    + `${count(model.turns / model.runs)} turns on average`
  );
}

function listLines(tally: Tally): string[] {
  const models = Object.entries(tally.models).toSorted(
    ([, a], [, b]) => b.runs - a.runs,
  );
  return [
    ...(models.length === 0
      ? [
          'No builds',
        ]
      : [
          'Builds by model:',
          ...models.map(modelLine),
        ]),
    ...(tally.notes.length === 0
      ? [
          'No notes from you',
        ]
      : [
          'Your latest notes:',
          ...tally.notes.slice(-5).map((n) => `  ${n}`),
        ]),
  ];
}

export function statsReport(all: Event[], now: Date, days: number): string[] {
  const since = new Date(now.getTime() - days * dayMs);
  const window = all.filter((e) => Date.parse(e.createdAt) >= since.getTime());
  const tally = tallyOf(window);
  const merged = [
    ...new Set(tally.merged),
  ];
  return [
    `Last ${plural(days, 'day')}, since ` + since.toISOString().slice(0, 10),
    `Items: ${new Set(tally.started).size} started · ${merged.length} merged · `
      + `${new Set(tally.abandoned).size} abandoned`,
    ...mergedLines(all, merged),
    backLine(tally.backs),
    waitLine(tally.waits),
    ...listLines(tally),
  ];
}
