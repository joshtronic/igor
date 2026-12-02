import ts from 'typescript';
import { nodeCheck } from './code.ts';

function isRawError(node: ts.Node): boolean {
  return (
    ts.isNewExpression(node)
    && ts.isIdentifier(node.expression)
    && node.expression.text === 'Error'
  );
}

export const noRawError = nodeCheck({
  matches: isRawError,
  message: 'throw IgorError from src/errors/index.ts',
  name: 'no-raw-error',
  skip: (file) => file.startsWith('src/errors/'),
});
