import ts from 'typescript';
import type { Entry } from './order.ts';
import { orderCheck } from './order.ts';

function member(node: ts.TypeElement): Entry[] {
  const name = node.name;
  if (!name || !(ts.isIdentifier(name) || ts.isStringLiteral(name))) {
    return [];
  }
  const optional = node.questionToken !== undefined;
  return [
    {
      group: Number(optional),
      label: optional ? `${name.text}?` : name.text,
      name: name.text,
    },
  ];
}

function lists(node: ts.Node): Entry[][] {
  return ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)
    ? [
        node.members.flatMap(member),
      ]
    : [];
}

export const sortedTypeMembers = orderCheck({
  lists,
  name: 'sorted-type-members',
  noun: 'members',
});
