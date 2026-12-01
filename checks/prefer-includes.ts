import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

function isOr(node: ts.Node): node is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(node)
    && node.operatorToken.kind === ts.SyntaxKind.BarBarToken
  );
}

function operands(node: ts.Expression): ts.Expression[] {
  return isOr(node)
    ? [...operands(node.left), ...operands(node.right)]
    : [node];
}

function isLiteral(node: ts.Expression): boolean {
  return ts.isStringLiteral(node) || ts.isNumericLiteral(node);
}

function comparedValue(node: ts.Expression, source: ts.SourceFile) {
  if (
    !ts.isBinaryExpression(node)
    || node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken
  ) {
    return undefined;
  }
  if (isLiteral(node.right)) {
    return node.left.getText(source);
  }
  return isLiteral(node.left) ? node.right.getText(source) : undefined;
}

function repeats(node: ts.BinaryExpression, source: ts.SourceFile): boolean {
  const values = operands(node).map((o) => comparedValue(o, source));
  return values.some((v, i) => v !== undefined && values.indexOf(v) !== i);
}

function chains(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    if (isOr(node) && !isOr(node.parent) && repeats(node, source)) {
      found.push({
        message: 'one value compared to several literals; use [...].includes',
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const preferIncludes = codeCheck({
  find: chains,
  name: 'prefer-includes',
});
