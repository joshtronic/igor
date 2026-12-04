import { posix } from 'node:path';
import ts from 'typescript';
import type { Hit } from './code.ts';
import { codeCheck, walk } from './code.ts';

function specifier(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (
    ts.isCallExpression(node)
    && node.expression.kind === ts.SyntaxKind.ImportKeyword
  ) {
    return node.arguments[0];
  }
  return undefined;
}

function featureOf(file: string): string | undefined {
  return file.startsWith('src/') ? file.split('/')[1] : undefined;
}

function crossing(file: string, spec: string): string | undefined {
  const target = posix.normalize(posix.join(posix.dirname(file), spec));
  const feature = featureOf(target);
  if (
    !spec.startsWith('.')
    || !feature
    || feature === featureOf(file)
    || target === `src/${feature}/index.ts`
  ) {
    return undefined;
  }
  return `imports ${spec}; use src/${feature}/index.ts`;
}

function crossings(source: ts.SourceFile, file: string): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    const literal = specifier(node);
    if (!literal || !ts.isStringLiteral(literal)) {
      return;
    }
    const message = crossing(file, literal.text);
    if (message) {
      found.push({
        message,
        offset: literal.getStart(source),
      });
    }
  });
  return found;
}

export const importBoundaries = codeCheck({
  find: crossings,
  name: 'import-boundaries',
  skip: (file) => featureOf(file) === undefined,
});
