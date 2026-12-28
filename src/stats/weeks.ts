import type { Event } from '../store/index.ts';
import { dayMs, plural } from './format.ts';
import { builtBy, isSentBack, tallyOf } from './tally.ts';

export type FirstPass = {
  first: number;
  merged: number;
};

export function firstPassBy(
  all: Event[],
  merged: number[],
): Record<string, FirstPass> {
  const by: Record<string, FirstPass> = {};
  for (const id of merged) {
    const model = builtBy(all, id);
    if (!model) {
      continue;
    }
    const seen = by[model] ?? {
      first: 0,
      merged: 0,
    };
    by[model] = {
      first: seen.first + (isSentBack(all, id) ? 0 : 1),
      merged: seen.merged + 1,
    };
  }
  return by;
}

function weekLine(all: Event[], from: number, to: number): string {
  const tally = tallyOf(
    all.filter((e) => {
      const at = Date.parse(e.createdAt);
      return at >= from && at < to;
    }),
  );
  const merged = [
    ...new Set(tally.merged),
  ];
  const first = merged.filter((id) => !isSentBack(all, id)).length;
  const backs = Object.values(tally.backs).reduce((sum, n) => sum + n, 0);
  const builds = Object.values(tally.models).reduce((s, m) => s + m.runs, 0);
  return (
    `  ${new Date(from).toISOString().slice(0, 10)}: `
    + `${merged.length} merged, ${first} first pass, `
    + `${backs} sent back, ${plural(builds, 'build')}`
  );
}

export function weekLines(all: Event[], now: Date, days: number): string[] {
  if (days <= 7) {
    return [];
  }
  const since = now.getTime() - days * dayMs;
  const lines = [
    'By week:',
  ];
  for (let from = since; from < now.getTime(); from += 7 * dayMs) {
    lines.push(
      weekLine(all, from, Math.min(from + 7 * dayMs, now.getTime() + 1)),
    );
  }
  return lines;
}
