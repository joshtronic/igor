import ts from 'typescript';
import { nodeCheck } from './code.ts';

function isAsConst(node: ts.AsExpression): boolean {
  return (
    ts.isTypeReferenceNode(node.type)
    && ts.isIdentifier(node.type.typeName)
    && node.type.typeName.text === 'const'
  );
}

function isCast(node: ts.Node): boolean {
  return (
    (ts.isAsExpression(node) && !isAsConst(node))
    || ts.isTypeAssertionExpression(node)
  );
}

export const noCasts = nodeCheck({
  matches: isCast,
  message: 'cast; narrow the type instead, or allow it with a reason',
  name: 'no-casts',
});
