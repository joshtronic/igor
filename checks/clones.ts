import ts from 'typescript';
import { parse } from './code.ts';

type Source = {
  file: string;
  text: string;
};

type Token = {
  kind: string;
  line: number;
};

type Spot = {
  end: number;
  file: string;
  start: number;
};

export type Clone = {
  a: Spot;
  b: Spot;
  tokens: number;
};

type At = {
  file: number;
  index: number;
};

type Named = {
  file: string;
  list: Token[];
};

const literals = new Set([
  ts.SyntaxKind.BigIntLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);

function kind(node: ts.Node, source: ts.SourceFile, exact: boolean): string {
  const named = ts.isIdentifier(node) || ts.isPrivateIdentifier(node);
  if (!(named || literals.has(node.kind))) {
    return String(node.kind);
  }
  if (exact) {
    return `${node.kind}:${node.getText(source)}`;
  }
  return named ? 'name' : 'literal';
}

export function tokens(text: string, exact = false): Token[] {
  const source = parse(text);
  const out: Token[] = [];
  function visit(node: ts.Node): void {
    if (
      ts.isJSDoc(node)
      || ts.isImportDeclaration(node)
      || node.kind === ts.SyntaxKind.EndOfFileToken
    ) {
      return;
    }
    const children = node.getChildren(source);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const start = node.getStart(source);
    const line = source.getLineAndCharacterOfPosition(start).line + 1;
    out.push({
      line,
      kind: kind(node, source, exact),
    });
  }
  visit(source);
  return out;
}

function windows(files: Token[][], size: number): Map<string, At[]> {
  const seen = new Map<string, At[]>();
  files.forEach((list, file) => {
    for (let index = 0; index + size <= list.length; index += 1) {
      const key = list
        .slice(index, index + size)
        .map((t) => t.kind)
        .join(' ');
      seen.set(key, [
        ...(seen.get(key) ?? []),
        {
          file,
          index,
        },
      ]);
    }
  });
  return seen;
}

function pairKey(first: At, second: At, shift = 0): string {
  const firstKey = `${first.file}:${first.index + shift}`;
  return `${firstKey}:${second.file}:${second.index + shift}`;
}

function pairs(
  seen: Map<string, At[]>,
  size: number,
): [
  At,
  At,
][] {
  const out: [
    At,
    At,
  ][] = [];
  for (const spots of seen.values()) {
    spots.forEach((first, i) => {
      for (const second of spots.slice(i + 1)) {
        if (first.file !== second.file || second.index - first.index >= size) {
          out.push([
            first,
            second,
          ]);
        }
      }
    });
  }
  return out;
}

function spot(files: Named[], at: At, length: number): Spot {
  const named = files[at.file];
  const first = named?.list[at.index]?.line ?? 0;
  const last = named?.list[at.index + length - 1]?.line ?? first;
  return {
    end: last,
    file: named?.file ?? '',
    start: first,
  };
}

function cap(first: At, second: At, length: number): number {
  return first.file === second.file
    ? Math.min(length, second.index - first.index)
    : length;
}

export function findClones(
  sources: Source[],
  size: number,
  exact = false,
): Clone[] {
  const files = sources.map((s) => ({
    file: s.file,
    list: tokens(s.text, exact),
  }));
  const lists = files.map((f) => f.list);
  const found = pairs(windows(lists, size), size);
  const known = new Set(found.map(([a, b]) => pairKey(a, b)));
  const clones: Clone[] = [];
  for (const [first, second] of found) {
    if (known.has(pairKey(first, second, -1))) {
      continue;
    }
    let run = 1;
    while (known.has(pairKey(first, second, run))) {
      run += 1;
    }
    const length = cap(first, second, run - 1 + size);
    clones.push({
      a: spot(files, first, length),
      b: spot(files, second, length),
      tokens: length,
    });
  }
  return clones;
}
