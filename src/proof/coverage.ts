import { isAbsolute, join, relative } from 'node:path';

export type Hits = Map<string, Map<number, number>>;

export type Covered = {
  covered: number;
  tracked: number;
};

function fileIn(root: string, path: string): string {
  return isAbsolute(path) ? relative(root, path) : path;
}

function lcovHits(text: string, root: string): Hits {
  const records = text.split('end_of_record').map((part) => {
    const file = /^SF:(.+)$/m.exec(part)?.[1]?.trim() ?? '';
    const lines = [
      ...part.matchAll(/^DA:(\d+),(\d+)/gm),
    ].map(
      (
        da,
      ): [
        number,
        number,
      ] => [
        Number(da[1]),
        Number(da[2]),
      ],
    );
    return [
      fileIn(root, file),
      new Map(lines),
    ] as const;
  });
  return new Map(records.filter(([file]) => file !== ''));
}

function coberturaHits(xml: string, root: string): Hits {
  const source = /<source>([^<]*)<\/source>/.exec(xml)?.[1]?.trim() ?? root;
  const out: Hits = new Map();
  for (const found of xml.matchAll(
    /<class\b[^>]*\bfilename="([^"]+)"[^>]*>([\s\S]*?)<\/class>/g,
  )) {
    const name = found[1] ?? '';
    const lines = new Map<number, number>();
    for (const line of (found[2] ?? '').matchAll(
      /<line\b[^>]*\bnumber="(\d+)"[^>]*\bhits="(\d+)"/g,
    )) {
      lines.set(Number(line[1]), Number(line[2]));
    }
    out.set(fileIn(root, isAbsolute(name) ? name : join(source, name)), lines);
  }
  return out;
}

export function hitsOf(text: string, root: string): Hits {
  return text.trimStart().startsWith('<')
    ? coberturaHits(text, root)
    : lcovHits(text, root);
}

export function changedCoverage(
  hits: Hits,
  added: Map<string, number[]>,
): Covered {
  const counts = [
    ...added,
  ].flatMap(([file, lines]) =>
    lines.flatMap((line) => {
      const count = hits.get(file)?.get(line);
      return count === undefined
        ? []
        : [
            count,
          ];
    }),
  );
  return {
    covered: counts.filter((count) => count > 0).length,
    tracked: counts.length,
  };
}
