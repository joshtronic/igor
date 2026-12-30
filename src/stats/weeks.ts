import type { Event } from '../store/index.ts';
import { builtBy, isSentBack } from './tally.ts';

export type FirstPass = {
  first: number;
  merged: number;
};

export function firstPassBy(
  all: Event[],
  merged: number[],
): Record<string, FirstPass> {
  const by: Record<string, FirstPass> = {};
  const built = merged.flatMap(
    (
      id,
    ): [
      number,
      string,
    ][] => {
      const model = builtBy(all, id);
      return model
        ? [
            [
              id,
              model,
            ],
          ]
        : [];
    },
  );
  for (const [id, model] of built) {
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
