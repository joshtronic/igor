import ts from 'typescript';
import { nodeCheck } from './code.ts';

function isTarget(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent)) {
    return (
      parent.left === node
      && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
    );
  }
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
    return parent.initializer === node;
  }
  if (ts.isPropertyAssignment(parent)) {
    return parent.initializer === node && isTarget(parent.parent);
  }
  return (
    (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent))
    && isTarget(parent)
  );
}

function hasConsecutiveSkips(node: ts.Node): boolean {
  if (
    !ts.isArrayBindingPattern(node)
    && !(ts.isArrayLiteralExpression(node) && isTarget(node))
  ) {
    return false;
  }
  let skipped = false;
  for (const element of node.elements) {
    const omitted = ts.isOmittedExpression(element);
    if (skipped && omitted) {
      return true;
    }
    skipped = omitted;
  }
  return false;
}

export const noUnreadableArrayDestructuring = nodeCheck({
  matches: hasConsecutiveSkips,
  message: 'avoid consecutive skipped elements; use named fields or indexing',
  name: 'no-unreadable-array-destructuring',
});
