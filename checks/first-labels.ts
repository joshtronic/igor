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

export function syntaxLabel(kind: ts.SyntaxKind): string {
  const name = kindNames.get(kind) ?? String(kind);
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return byName.get(name) ?? words;
}
