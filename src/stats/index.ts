import type { Event } from '../store/index.ts';
import {
  count,
  dayMs,
  duration,
  largestFirst,
  percent,
  plural,
} from './format.ts';
import type { ModelTally, Tally, Wait } from './tally.ts';
import { isSentBack, spentOn, stopKinds, tallyOf } from './tally.ts';
import type { FirstPass } from './weeks.ts';
import { firstPassBy, weekLines } from './weeks.ts';

export { duration };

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
  const sorted = largestFirst(backs);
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

const stopNames: Record<string, string> = {
  api_unavailable: 'outage',
  auth_failed: 'sign-in',
  model_unavailable: 'missing model',
  usage_limit: 'usage limit',
};

function stopLine(stops: Record<string, number>): string {
  const parts = stopKinds
    .filter((kind) => (stops[kind] ?? 0) > 0)
    .map((kind) => plural(stops[kind] ?? 0, stopNames[kind] ?? kind));
  return parts.length === 0 ? 'No stops' : `Stops: ${parts.join(', ')}`;
}

function dollars(cost: number): string {
  return cost < 0.01 ? '<$0.01' : `$${cost.toFixed(2)}`;
}

function costLine(costs: Record<string, number>): string {
  const parts = largestFirst(costs).map(
    ([provider, cost]) => `${provider} ${dollars(cost)}`,
  );
  return parts.length === 0
    ? 'No cost counted'
    : `Cost pi counted: ${parts.join(', ')}`;
}

function modelLine(
  passes: Record<string, FirstPass>,
  key: string,
  model: ModelTally,
): string {
  const pass = passes[key];
  const first = pass
    ? `${pass.first} of ${pass.merged} merged first pass, `
    : '';
  return (
    `  ${key}: ${plural(model.runs, 'run')}, ${model.succeeded} succeeded, `
    + `${first}${count(model.tokens / model.runs)} tokens and `
    + `${count(model.turns / model.runs)} turns on average`
  );
}

function listLines(tally: Tally, passes: Record<string, FirstPass>): string[] {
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
          ...models.map(([key, model]) => modelLine(passes, key, model)),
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
    stopLine(tally.stops),
    costLine(tally.costs),
    ...listLines(tally, firstPassBy(all, merged)),
    ...weekLines(all, now, days),
  ];
}
