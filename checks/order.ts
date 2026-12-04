import type ts from 'typescript';
import type { Hit } from './code.ts';
import { codeCheck, walk } from './code.ts';
import type { Check } from './files.ts';

export type Entry = {
  group: number;
  label: string;
  name: string;
};

type OrderCheck = {
  lists: (node: ts.Node) => Entry[][];
  name: string;
  noun: string;
};

const natural = new Intl.Collator('en', {
  caseFirst: 'upper',
  numeric: true,
});

function misordered(entries: Entry[]): string | undefined {
  const sorted = [
    ...entries,
  ].sort((a, b) => a.group - b.group || natural.compare(a.name, b.name));
  if (sorted.every((e, i) => e === entries[i])) {
    return undefined;
  }
  return sorted.map((e) => e.label).join(', ');
}

export function orderCheck({ lists, name, noun }: OrderCheck): Check {
  function find(source: ts.SourceFile): Hit[] {
    const found: Hit[] = [];
    walk(source, (node) => {
      for (const order of lists(node).flatMap((l) => misordered(l) ?? [])) {
        found.push({
          message: `${noun} out of order; expected ${order}`,
          offset: node.getStart(source),
        });
      }
    });
    return found;
  }
  return codeCheck({
    find,
    name,
  });
}
