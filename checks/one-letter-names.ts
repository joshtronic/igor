import ts from 'typescript';
import { nodeCheck } from './code.ts';

function isInlineCallback(node: ts.Node): boolean {
  if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
    return false;
  }
  const call = node.parent;
  return (
    (ts.isCallExpression(call) || ts.isNewExpression(call))
    && call.arguments?.some((argument) => argument === node) === true
  );
}

function owner(binding: ts.Node): ts.Node {
  let node = binding;
  while (
    ts.isBindingElement(node)
    || ts.isObjectBindingPattern(node)
    || ts.isArrayBindingPattern(node)
  ) {
    node = node.parent;
  }
  return node;
}

const counters = new Set([
  'i',
  'j',
  'k',
]);

function isLoopCounter(node: ts.Identifier): boolean {
  const list = node.parent.parent;
  return (
    counters.has(node.text)
    && ts.isVariableDeclarationList(list)
    && ts.isForStatement(list.parent)
    && list.parent.initializer === list
  );
}

function isNamed(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isParameter(parent) || ts.isBindingElement(parent)) {
    const declared = owner(parent);
    return (
      parent.name === node
      && !(ts.isParameter(declared) && isInlineCallback(declared.parent))
    );
  }
  return (
    (ts.isVariableDeclaration(parent)
      || ts.isFunctionDeclaration(parent)
      || ts.isClassDeclaration(parent))
    && parent.name === node
  );
}

function isOneLetter(node: ts.Node): boolean {
  return (
    ts.isIdentifier(node)
    && node.text.length === 1
    && node.text !== '_'
    && !isLoopCounter(node)
    && isNamed(node)
  );
}

export const oneLetterNames = nodeCheck({
  matches: isOneLetter,
  message: 'a one-letter name; spell it out',
  name: 'one-letter-names',
});
