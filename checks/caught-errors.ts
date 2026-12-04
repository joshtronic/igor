import ts from 'typescript';
import { nodeCheck, walk } from './code.ts';

function isUsed(name: string, block: ts.Block): boolean {
  let found = false;
  walk(block, (node) => {
    found ||= ts.isIdentifier(node) && node.text === name;
  });
  return found;
}

function isDropped(node: ts.Node): boolean {
  if (!ts.isCatchClause(node)) {
    return false;
  }
  const name = node.variableDeclaration?.name;
  return !(name && ts.isIdentifier(name) && isUsed(name.text, node.block));
}

export const caughtErrors = nodeCheck({
  matches: isDropped,
  message: 'name the caught error and use it: rethrow, wrap or log it',
  name: 'caught-errors',
});
