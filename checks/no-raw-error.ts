import ts from 'typescript';
import { codeCheck, type Hit, walk } from './code.ts';

function rawErrors(source: ts.SourceFile): Hit[] {
  const found: Hit[] = [];
  walk(source, (node) => {
    if (
      ts.isNewExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'Error'
    ) {
      found.push({
        message: 'throw IgorError from src/errors/index.ts',
        offset: node.getStart(source),
      });
    }
  });
  return found;
}

export const noRawError = codeCheck({
  find: rawErrors,
  name: 'no-raw-error',
  skip: (file) => file.startsWith('src/errors/'),
});
