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

function pairKey(a: At, b: At, shift = 0): string {
  return `${a.file}:${a.index + shift}:${b.file}:${b.index + shift}`;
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
    spots.forEach((a, i) => {
      for (const b of spots.slice(i + 1)) {
        if (a.file !== b.file || b.index - a.index >= size) {
          out.push([
            a,
            b,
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

function cap(a: At, b: At, length: number): number {
  return a.file === b.file ? Math.min(length, b.index - a.index) : length;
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
  for (const [a, b] of found) {
    if (known.has(pairKey(a, b, -1))) {
      continue;
    }
    let run = 1;
    while (known.has(pairKey(a, b, run))) {
      run += 1;
    }
    const length = cap(a, b, run - 1 + size);
    clones.push({
      a: spot(files, a, length),
      b: spot(files, b, length),
      tokens: length,
    });
  }
  return clones;
}
