import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

const looksLikeSql = /\b(SELECT|INSERT|UPDATE|DELETE|VALUES|WHERE)\b/;

function positionalSql(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      && looksLikeSql.test(node.text)
      && /\?/.test(node.text)
    ) {
      found.push({
        message: 'use named params (:name), not ?',
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const sqlNamedParams = codeCheck({
  find: positionalSql,
  name: 'sql-named-params',
});
