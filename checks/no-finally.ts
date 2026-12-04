import ts from 'typescript';
import { nodeCheck } from './code.ts';

function hasFinally(node: ts.Node): boolean {
  return ts.isTryStatement(node) && node.finallyBlock !== undefined;
}

export const noFinally = nodeCheck({
  matches: hasFinally,
  message: 'clean up with using; a throwing finally hides the real error',
  name: 'no-finally',
});
