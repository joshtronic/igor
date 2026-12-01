import { join, posix } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';

const name = 'import-boundaries';

function specifiers(text: string): { spec: string; offset: number }[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: { spec: string; offset: number }[] = [];
  function visit(node: ts.Node): void {
    const literal =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier
        ? node.moduleSpecifier
        : ts.isCallExpression(node)
            && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
    if (literal && ts.isStringLiteral(literal)) {
      found.push({ spec: literal.text, offset: literal.getStart(source) });
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return found;
}

function featureOf(file: string): string | undefined {
  return file.startsWith('src/') ? file.split('/')[1] : undefined;
}

export const importBoundaries: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      const feature = featureOf(file);
      if (!feature || !/\.tsx?$/.test(file)) {
        continue;
      }
      const text = await Bun.file(join(root, file)).text();
      for (const { spec, offset } of specifiers(text)) {
        if (!spec.startsWith('.')) {
          continue;
        }
        const target = posix.normalize(posix.join(posix.dirname(file), spec));
        const targetFeature = featureOf(target);
        if (!targetFeature || targetFeature === feature) {
          continue;
        }
        if (target === `src/${targetFeature}/index.ts`) {
          continue;
        }
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: `imports ${spec}; use src/${targetFeature}/index.ts`,
        });
      }
    }
    return findings;
  },
};
