import { join } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';

const name = 'sql-named-params';

const looksLikeSql = /\b(SELECT|INSERT|UPDATE|DELETE|VALUES|WHERE)\b/;

function positionalSql(text: string): number[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      && looksLikeSql.test(node.text)
      && /\?/.test(node.text)
    ) {
      found.push(node.getStart(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export const sqlNamedParams: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      if (!/\.tsx?$/.test(file)) {
        continue;
      }
      const text = await Bun.file(join(root, file)).text();
      for (const offset of positionalSql(text)) {
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: 'use named params (:name), not ?',
        });
      }
    }
    return findings;
  },
};
