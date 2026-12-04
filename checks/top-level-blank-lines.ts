import ts from 'typescript';
import type { Hit } from './code.ts';
import { codeCheck } from './code.ts';

function touching(source: ts.SourceFile): Hit[] {
  const text = source.getFullText();
  return source.statements.flatMap((next, i) => {
    const prev = source.statements[i - 1];
    if (
      !prev
      || (ts.isImportDeclaration(prev) && ts.isImportDeclaration(next))
      || (ts.isExportDeclaration(prev) && ts.isExportDeclaration(next))
      || /\n[ \t]*\n/.test(text.slice(prev.getEnd(), next.getStart(source)))
    ) {
      return [];
    }
    return [
      {
        message: 'no blank line before this top-level statement',
        offset: next.getStart(source),
      },
    ];
  });
}

export const topLevelBlankLines = codeCheck({
  find: touching,
  name: 'top-level-blank-lines',
});
