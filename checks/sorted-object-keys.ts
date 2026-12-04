import ts from 'typescript';
import type { Entry } from './order.ts';
import { orderCheck } from './order.ts';

function key(node: ts.ObjectLiteralElementLike): Entry | undefined {
  const name = node.name;
  if (
    !name
    || ts.isComputedPropertyName(name)
    || ts.isPrivateIdentifier(name)
  ) {
    return undefined;
  }
  const shorthand = ts.isShorthandPropertyAssignment(node);
  return {
    group: shorthand ? 0 : 1,
    label: name.text,
    name: name.text,
  };
}

function lists(node: ts.Node): Entry[][] {
  if (!ts.isObjectLiteralExpression(node)) {
    return [];
  }
  const out: Entry[][] = [
    [],
  ];
  for (const property of node.properties) {
    const found = key(property);
    if (found) {
      out.at(-1)?.push(found);
    } else {
      out.push([]);
    }
  }
  return out;
}

export const sortedObjectKeys = orderCheck({
  lists,
  name: 'sorted-object-keys',
  noun: 'keys',
});
