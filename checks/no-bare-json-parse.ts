import ts from 'typescript';
import { nodeCheck } from './code.ts';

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

function isBareParse(node: ts.Node, source: ts.SourceFile): boolean {
  return isJsonParse(node, source) || isJsonMethodCall(node);
}

export const noBareJsonParse = nodeCheck({
  matches: isBareParse,
  message: 'use parseJson from src/json/index.ts (it returns unknown)',
  name: 'no-bare-json-parse',
  skip: (file) => file.startsWith('src/json/'),
});
