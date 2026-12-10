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

const pair = new Set([
  'a',
  'b',
  'c',
]);

function scopeOf(node: ts.Node): ts.Node {
  let scope = node.parent;
  while (!(ts.isFunctionLike(scope) || ts.isSourceFile(scope))) {
    scope = scope.parent;
  }
  return scope;
}

function isDeclared(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isParameter(parent)
      || ts.isBindingElement(parent)
      || ts.isVariableDeclaration(parent))
    && parent.name === node
  );
}

function declaredIn(scope: ts.Node): Set<string> {
  const names = new Set<string>();
  function visit(node: ts.Node): void {
    if (
      ts.isIdentifier(node)
      && pair.has(node.text)
      && isDeclared(node)
      && scopeOf(node) === scope
    ) {
      names.add(node.text);
    }
    if (node === scope || !ts.isFunctionLike(node)) {
      ts.forEachChild(node, visit);
    }
  }
  visit(scope);
  return names;
}

function isMember(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertySignature(parent)
      || ts.isMethodSignature(parent)
      || ts.isPropertyDeclaration(parent)
      || (ts.isMethodDeclaration(parent)
        && !ts.isObjectLiteralExpression(parent.parent)))
    && parent.name === node
  );
}

function siblings(node: ts.Identifier): Set<string> {
  const members = node.parent.parent;
  const names = new Set<string>();
  ts.forEachChild(members, (member) => {
    const isMemberNode = ts.isTypeElement(member) || ts.isClassElement(member);
    if (isMemberNode && member.name && ts.isIdentifier(member.name)) {
      names.add(member.name.text);
    }
  });
  return names;
}

function isInPair(node: ts.Identifier): boolean {
  if (!pair.has(node.text)) {
    return false;
  }
  const names = isMember(node) ? siblings(node) : declaredIn(scopeOf(node));
  return names.has('a') && names.has('b');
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
    isMember(node)
    || ((ts.isVariableDeclaration(parent)
      || ts.isFunctionDeclaration(parent)
      || ts.isClassDeclaration(parent))
      && parent.name === node)
  );
}

function isOneLetter(node: ts.Node): boolean {
  return (
    ts.isIdentifier(node)
    && node.text.length === 1
    && node.text !== '_'
    && !isLoopCounter(node)
    && isNamed(node)
    && !isInPair(node)
  );
}

export const oneLetterNames = nodeCheck({
  matches: isOneLetter,
  message: 'a one-letter name; spell it out',
  name: 'one-letter-names',
});
