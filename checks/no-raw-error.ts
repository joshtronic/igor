import { join } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';

const name = 'no-raw-error';

function rawErrors(text: string): number[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: number[] = [];

  function visit(node: ts.Node): void {
    if (
      ts.isNewExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'Error'
    ) {
      found.push(node.getStart(source));
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return found;
}

export const noRawError: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      if (!/\.tsx?$/.test(file) || file.startsWith('src/errors/')) {
        continue;
      }
      const text = await Bun.file(join(root, file)).text();
      for (const offset of rawErrors(text)) {
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: 'throw IgorError from src/errors/index.ts',
        });
      }
    }
    return findings;
  },
};
