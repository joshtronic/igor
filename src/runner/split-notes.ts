import type { ItemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import { runsOf } from './record.ts';

function surprisesOf(build: unknown): string[] {
  const listed =
    isRecord(build) && Array.isArray(build.surprises) ? build.surprises : [];
  return listed
    .filter(isRecord)
    .map((x) => `- ${String(x.file)}: ${String(x.note)}`);
}

export function splitNotes(s: Store, item: ItemState): string[] {
  const capped = runsOf(s, item.id, 'build').findLast(
    (r) => r.outcome === 'capped',
  );
  if (item.step !== 'shape' || !capped) {
    return [];
  }
  const files = Array.isArray(capped.files) ? capped.files.map(String) : [];
  const surprises = surprisesOf(item.artifacts.build);
  return [
    '',
    'The first build passed the 400-line cap. Plan this item as slices',
    'of at most 400 changed lines each; its code so far is kept for',
    'slice 1. Files it changed, with lines:',
    ...files.map((f) => `- ${f}`),
    ...(surprises.length === 0
      ? []
      : [
          '',
          'Its surprises:',
          ...surprises,
        ]),
  ];
}
