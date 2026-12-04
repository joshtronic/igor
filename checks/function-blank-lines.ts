import ts from 'typescript';
import type { Hit } from './code.ts';
import { codeCheck, walk } from './code.ts';

type Range = {
  end: number;
  start: number;
};

type Ranges = {
  bodies: Range[];
  texts: Range[];
};

function body(node: ts.Node): ts.Block | undefined {
  const fn =
    ts.isFunctionDeclaration(node)
    || ts.isFunctionExpression(node)
    || ts.isArrowFunction(node)
    || ts.isMethodDeclaration(node)
    || ts.isConstructorDeclaration(node)
    || ts.isAccessor(node);
  return fn && node.body && ts.isBlock(node.body) ? node.body : undefined;
}

function isText(node: ts.Node): boolean {
  return (
    ts.isStringLiteral(node)
    || ts.isNoSubstitutionTemplateLiteral(node)
    || ts.isTemplateExpression(node)
  );
}

function ranges(source: ts.SourceFile): Ranges {
  const bodies: Range[] = [];
  const texts: Range[] = [];
  walk(source, (node) => {
    const block = body(node);
    if (block) {
      bodies.push({
        end: block.getEnd(),
        start: block.getStart(source),
      });
    }
    if (isText(node)) {
      texts.push({
        end: node.getEnd(),
        start: node.getStart(source),
      });
    }
  });
  return {
    bodies,
    texts,
  };
}

function isWithin(offset: number, list: Range[]): boolean {
  return list.some((r) => offset > r.start && offset < r.end);
}

function blankLines(source: ts.SourceFile): Hit[] {
  const { bodies, texts } = ranges(source);
  const found: Hit[] = [];
  let offset = 0;
  for (const line of source.getFullText().split('\n')) {
    if (
      line.trim() === ''
      && isWithin(offset, bodies)
      && !isWithin(offset, texts)
    ) {
      found.push({
        offset,
        message: 'blank line inside a function; split the function instead',
      });
    }
    offset += line.length + 1;
  }
  return found;
}

export const functionBlankLines = codeCheck({
  find: blankLines,
  name: 'function-blank-lines',
});
