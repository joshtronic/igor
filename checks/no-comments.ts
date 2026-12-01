import { join } from 'node:path';
import ts from 'typescript';
import { type Check, type Finding, lineOf, listFiles } from './files.ts';
import { isAllowComment } from './suppressions.ts';

const name = 'no-comments';

function commentOffsets(text: string): number[] {
  const source = ts.createSourceFile(
    'x.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const seen = new Set<number>();
  function visit(node: ts.Node): void {
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []),
      ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? []),
    ];
    for (const range of ranges) {
      if (!isAllowComment(text.slice(range.pos, range.end))) {
        seen.add(range.pos);
      }
    }
    for (const child of node.getChildren(source)) {
      visit(child);
    }
  }

  visit(source);
  return [...seen].sort((a, b) => a - b);
}

export const noComments: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      if (!/\.tsx?$/.test(file)) {
        continue;
      }
      const text = await Bun.file(join(root, file)).text();
      for (const offset of commentOffsets(text)) {
        findings.push({
          check: name,
          file,
          line: lineOf(text, offset),
          message: 'comment',
        });
      }
    }
    return findings;
  },
};
