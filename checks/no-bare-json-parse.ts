import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

function isJsonParse(node: ts.Node, source: ts.SourceFile): boolean {
  return (
    ts.isPropertyAccessExpression(node)
    && node.expression.getText(source) === 'JSON'
    && node.name.text === 'parse'
  );
}

function isJsonMethodCall(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node)
    && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.text === 'json'
    && node.arguments.length === 0
  );
}

function parseCalls(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    if (isJsonParse(node, source) || isJsonMethodCall(node)) {
      found.push({
        message: 'use parseJson from src/json/index.ts (it returns unknown)',
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const noBareJsonParse = codeCheck({
  find: parseCalls,
  name: 'no-bare-json-parse',
  skip: (file) => file.startsWith('src/json/'),
});
