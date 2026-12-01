import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

function isAsConst(node: ts.AsExpression): boolean {
  return (
    ts.isTypeReferenceNode(node.type)
    && ts.isIdentifier(node.type.typeName)
    && node.type.typeName.text === 'const'
  );
}

function casts(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    if (
      (ts.isAsExpression(node) && !isAsConst(node))
      || ts.isTypeAssertionExpression(node)
    ) {
      found.push({
        message: 'cast; narrow the type instead, or allow it with a reason',
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const noCasts = codeCheck({ find: casts, name: 'no-casts' });
