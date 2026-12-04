import ts from 'typescript';
import { nodeCheck } from './code.ts';

const prefixes = [
  'is',
  'has',
  'can',
  'should',
  'did',
  'will',
];

const prefixed = new RegExp(`^(${prefixes.join('|')})[A-Z]`);

function isBooleanType(type: ts.TypeNode): boolean {
  if (type.kind === ts.SyntaxKind.BooleanKeyword) {
    return true;
  }
  if (ts.isTypePredicateNode(type)) {
    return type.assertsModifier === undefined;
  }
  return (
    ts.isTypeReferenceNode(type)
    && type.typeName.getText() === 'Promise'
    && type.typeArguments?.length === 1
    && type.typeArguments[0]?.kind === ts.SyntaxKind.BooleanKeyword
  );
}

function isUnprefixedBoolean(node: ts.Node): boolean {
  if (!(ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node))) {
    return false;
  }
  return (
    node.type !== undefined
    && isBooleanType(node.type)
    && node.name !== undefined
    && !prefixed.test(node.name.getText())
  );
}

export const booleanNames = nodeCheck({
  matches: isUnprefixedBoolean,
  message: `returns a boolean; start the name with ${prefixes.join(', ')}`,
  name: 'boolean-names',
});
