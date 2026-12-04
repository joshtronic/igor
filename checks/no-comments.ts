import ts from 'typescript';
import type { Hit } from './code.ts';
import { codeCheck } from './code.ts';
import { isAllowComment } from './suppressions.ts';

function commentRanges(node: ts.Node, text: string): ts.CommentRange[] {
  return [
    ...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []),
    ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? []),
  ];
}

function comments(source: ts.SourceFile): Hit[] {
  const text = source.getFullText();
  const seen = new Set<number>();
  function visit(node: ts.Node): void {
    for (const range of commentRanges(node, text)) {
      if (!isAllowComment(text.slice(range.pos, range.end))) {
        seen.add(range.pos);
      }
    }
    for (const child of node.getChildren(source)) {
      visit(child);
    }
  }
  visit(source);
  return [
    ...seen,
  ]
    .sort((a, b) => a - b)
    .map((offset) => ({
      offset,
      message: 'comment',
    }));
}

export const noComments = codeCheck({
  find: comments,
  name: 'no-comments',
});
