import { join } from 'node:path';
import ts from 'typescript';
import type { Check, Finding } from './files.ts';
import { lineOf, listFiles } from './files.ts';

export type Hit = {
  message: string;
  offset: number;
};

type CodeCheck = {
  find: (source: ts.SourceFile, file: string) => Hit[];
  name: string;
  skip?: (file: string) => boolean;
};

export function parse(text: string): ts.SourceFile {
  return ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

type NodeCheck = {
  matches: (node: ts.Node, source: ts.SourceFile) => boolean;
  message: string;
  name: string;
  skip?: (file: string) => boolean;
};

export function codeCheck({ find, name, skip }: CodeCheck): Check {
  return {
    name,
    run: async (root): Promise<Finding[]> => {
      const findings: Finding[] = [];
      for (const file of await listFiles(root)) {
        if (!/\.tsx?$/.test(file) || skip?.(file)) {
          continue;
        }
        const text = await Bun.file(join(root, file)).text();
        for (const { message, offset } of find(parse(text), file)) {
          findings.push({
            file,
            message,
            check: name,
            line: lineOf(text, offset),
          });
        }
      }
      return findings;
    },
  };
}

export function nodeCheck({ matches, message, name, skip }: NodeCheck): Check {
  function find(source: ts.SourceFile): Hit[] {
    const found: Hit[] = [];
    walk(source, (node) => {
      if (matches(node, source)) {
        found.push({
          message,
          offset: node.getStart(source),
        });
      }
    });
    return found;
  }
  return codeCheck({
    find,
    name,
    skip,
  });
}
