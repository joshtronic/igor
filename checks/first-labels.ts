import ts from 'typescript';
import labels from './first-labels.json';

const kindNames = new Map<number, string>();

for (const [name, value] of Object.entries(ts.SyntaxKind)) {
  const isMarker = /^(First|Last)/.test(name);
  if (typeof value === 'number' && !isMarker && !kindNames.has(value)) {
    kindNames.set(value, name);
  }
}

const byName = new Map<string, string>(Object.entries(labels));

export function syntaxName(kind: ts.SyntaxKind): string {
  return kindNames.get(kind) ?? String(kind);
}

export function syntaxLabel(kind: ts.SyntaxKind): string | undefined {
  const name = syntaxName(kind);
  const label = byName.get(name);
  if (label !== undefined) {
    return label;
  }
  const isAmbiguous = /Keyword$/.test(name);
  return isAmbiguous
    ? undefined
    : name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}
