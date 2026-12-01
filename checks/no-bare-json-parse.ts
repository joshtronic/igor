import { join } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';

const name = 'no-bare-json-parse';

function parseCalls(text: string): number[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node)
      && node.expression.getText(source) === 'JSON'
      && node.name.text === 'parse'
    ) {
      found.push(node.getStart(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export const noBareJsonParse: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      if (!/\.tsx?$/.test(file) || file.startsWith('src/json/')) {
        continue;
      }
      const text = await Bun.file(join(root, file)).text();
      for (const offset of parseCalls(text)) {
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: 'use parseJson from src/json/index.ts',
        });
      }
    }
    return findings;
  },
};
