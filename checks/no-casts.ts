import { join } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';

const name = 'no-casts';

function isAsConst(node: ts.AsExpression): boolean {
  return (
    ts.isTypeReferenceNode(node.type)
    && ts.isIdentifier(node.type.typeName)
    && node.type.typeName.text === 'const'
  );
}

function casts(text: string): number[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: number[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isAsExpression(node) && !isAsConst(node))
      || ts.isTypeAssertionExpression(node)
    ) {
      found.push(node.getStart(source));
    }

    ts.forEachChild(node, visit);
  }

  visit(source);
  return found;
}

export const noCasts: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];

    for (const file of await listFiles(root)) {
      if (!/\.tsx?$/.test(file)) {
        continue;
      }

      const text = await Bun.file(join(root, file)).text();

      for (const offset of casts(text)) {
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: 'cast; narrow the type instead, or allow it with a reason',
        });
      }
    }

    return findings;
  },
};
