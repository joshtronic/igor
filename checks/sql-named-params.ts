import ts from 'typescript';
import { nodeCheck } from './code.ts';

const looksLikeSql = /\b(SELECT|INSERT|UPDATE|DELETE|VALUES|WHERE)\b/;

function isPositionalSql(node: ts.Node): boolean {
  return (
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    && looksLikeSql.test(node.text)
    && /\?/.test(node.text)
  );
}

export const sqlNamedParams = nodeCheck({
  matches: isPositionalSql,
  message: 'use named params (:name), not ?',
  name: 'sql-named-params',
});
