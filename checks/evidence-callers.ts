import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { parse, walk } from './code.ts';
import type { Added } from './evidence-diff.ts';
import { addedLines } from './evidence-diff.ts';
import { run } from './evidence-run.ts';

type Changed = {
  file: string;
  name: string;
  offset: number;
};

function exported(text: string): Map<string, ts.FunctionDeclaration> {
  const found = new Map<string, ts.FunctionDeclaration>();
  walk(parse(text), (node) => {
    const isExported =
      ts.isFunctionDeclaration(node)
      && node.name !== undefined
      && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (isExported && node.name) {
      found.set(node.name.text, node);
    }
  });
  return found;
}

function gitLines(root: string, args: string[]): string[] {
  return run(root, [
    'git',
    ...args,
  ])
    .out.split('\n')
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('fixtures/'));
}

function changedExports(root: string, base: string): Changed[] {
  const files = gitLines(root, [
    'diff',
    '--name-only',
    '--diff-filter=M',
    `${base}...HEAD`,
  ]);
  return files.flatMap((file) => {
    const before = exported(
      run(root, [
        'git',
        'show',
        `${base}:${file}`,
      ]).out,
    );
    const after = exported(readFileSync(join(root, file), 'utf8'));
    return [
      ...after,
    ]
      .filter(([name, node]) => {
        const was = before.get(name);
        return was !== undefined && was.getText() !== node.getText();
      })
      .map(([name, node]) => ({
        file,
        name,
        offset: node.name?.getStart() ?? 0,
      }));
  });
}

function service(root: string, files: string[]): ts.LanguageService {
  const options: ts.CompilerOptions = {
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    target: ts.ScriptTarget.ESNext,
  };
  return ts.createLanguageService({
    fileExists: existsSync,
    getCompilationSettings: () => options,
    getCurrentDirectory: () => root,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptFileNames: () => files.map((f) => join(root, f)),
    getScriptSnapshot: (path) =>
      existsSync(path)
        ? ts.ScriptSnapshot.fromString(readFileSync(path, 'utf8'))
        : undefined,
    getScriptVersion: () => '1',
    readFile: (path) =>
      existsSync(path) ? readFileSync(path, 'utf8') : undefined,
  });
}

function isImportOrExport(source: ts.SourceFile, at: number): boolean {
  let found = false;
  walk(source, (node) => {
    const isSpecifier =
      ts.isIdentifier(node)
      && node.getStart(source) === at
      && (ts.isImportSpecifier(node.parent)
        || ts.isExportSpecifier(node.parent));
    found ||= isSpecifier;
  });
  return found;
}

function callSites(
  root: string,
  ls: ts.LanguageService,
  changed: Changed,
  added: Added,
): string[] {
  const refs =
    ls.findReferences(join(root, changed.file), changed.offset) ?? [];
  return refs
    .flatMap((r) => r.references)
    .filter((r) => !r.isDefinition)
    .flatMap((r) => {
      const source = ls.getProgram()?.getSourceFile(r.fileName);
      if (!source || isImportOrExport(source, r.textSpan.start)) {
        return [];
      }
      const file = relative(root, r.fileName);
      const line =
        source.getLineAndCharacterOfPosition(r.textSpan.start).line + 1;
      return added.get(file)?.has(line)
        ? []
        : [
            `\`${file}:${line}\``,
          ];
    });
}

export function callers(root: string, base: string): string {
  const changed = changedExports(root, base);
  if (changed.length === 0) {
    return '📞 Callers of changed exports: none';
  }
  const ls = service(
    root,
    gitLines(root, [
      'ls-files',
    ]),
  );
  const added = addedLines(root, base);
  const lines = changed.map((c) => {
    const sites = callSites(root, ls, c, added);
    const where = sites.length > 0 ? sites.join(', ') : 'none outside the diff';
    return `- \`${c.name}\` in \`${c.file}\`: ${where}`;
  });
  return `📞 Callers of changed exports:\n\n${lines.join('\n')}`;
}
