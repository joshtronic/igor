import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

type Member = { name: string; optional: boolean };

const natural = new Intl.Collator('en', { caseFirst: 'upper', numeric: true });

function member(node: ts.TypeElement): Member | undefined {
  const name = node.name;
  if (!name || !(ts.isIdentifier(name) || ts.isStringLiteral(name))) {
    return undefined;
  }
  return { name: name.text, optional: node.questionToken !== undefined };
}

function expected(members: Member[]): Member[] {
  return [...members].sort(
    (a, b) =>
      Number(a.optional) - Number(b.optional)
      || natural.compare(a.name, b.name),
  );
}

function label(m: Member): string {
  return m.optional ? `${m.name}?` : m.name;
}

function members(node: ts.Node): readonly ts.TypeElement[] | undefined {
  return ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)
    ? node.members
    : undefined;
}

function outOfOrder(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    const named = members(node)?.flatMap((m) => member(m) ?? []) ?? [];
    const sorted = expected(named);
    if (sorted.some((m, i) => m !== named[i])) {
      const order = sorted.map(label).join(', ');
      found.push({
        message: `members out of order; expected ${order}`,
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const sortedTypeMembers = codeCheck({
  find: outOfOrder,
  name: 'sorted-type-members',
});
