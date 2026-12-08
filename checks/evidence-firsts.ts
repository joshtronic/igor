import { builtinModules } from 'node:module';
import ts from 'typescript';
import { IgorError } from '../src/errors/index.ts';
import { parse, walk } from './code.ts';
import { run } from './evidence-run.ts';
import { syntaxLabel, syntaxName } from './first-labels.ts';

type Uses = Map<string, string>;

const kindKey = 'kind:';

const notGlobals = new Set([
  ...builtinModules,
  'ffi',
  'global',
  'jsc',
  'sqlite',
]);

const globals = new Set(
  Object.getOwnPropertyNames(globalThis).filter((n) => !notGlobals.has(n)),
);

function isNamePosition(node: ts.Identifier): boolean {
  return 'name' in node.parent && node.parent.name === node;
}

function declared(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  walk(source, (node) => {
    const isOwnName =
      ts.isIdentifier(node)
      && isNamePosition(node)
      && !ts.isPropertyAccessExpression(node.parent);
    if (isOwnName) {
      names.add(node.text);
    }
  });
  return names;
}

function importUses(node: ts.ImportDeclaration): [
  string,
  ts.Node,
][] {
  const from = node.moduleSpecifier.getText().slice(1, -1);
  const bindings = node.importClause?.namedBindings;
  if (from.startsWith('.')) {
    return [];
  }
  if (!(bindings && ts.isNamedImports(bindings))) {
    return [
      [
        `\`${from}\``,
        node,
      ],
    ];
  }
  return bindings.elements.map((e) => [
    `\`${e.name.text}\` from \`${from}\``,
    e,
  ]);
}

function usesOf(
  node: ts.Node,
  own: Set<string>,
): [
  string,
  ts.Node,
][] {
  if (ts.isImportDeclaration(node)) {
    return importUses(node);
  }
  const isUsing =
    ts.isVariableDeclarationList(node)
    && (node.flags & ts.NodeFlags.Using) !== 0;
  if (isUsing) {
    return [
      [
        '`using` (a declaration disposed at scope end)',
        node,
      ],
    ];
  }
  if (!ts.isIdentifier(node)) {
    return [];
  }
  const parent = node.parent;
  const isBun =
    ts.isPropertyAccessExpression(parent)
    && parent.name === node
    && ts.isIdentifier(parent.expression)
    && parent.expression.text === 'Bun';
  if (isBun) {
    return [
      [
        `\`Bun.${node.text}\``,
        node,
      ],
    ];
  }
  const isBuiltIn =
    globals.has(node.text) && !isNamePosition(node) && !own.has(node.text);
  return isBuiltIn
    ? [
        [
          `\`${node.text}\` (a built-in)`,
          node,
        ],
      ]
    : [];
}

function record(uses: Uses, file: string, text: string): void {
  const source = parse(text);
  const own = declared(source);
  function note(key: string, node: ts.Node): void {
    if (!uses.has(key)) {
      const { line } = source.getLineAndCharacterOfPosition(
        node.getStart(source),
      );
      uses.set(key, `${file}:${line + 1}`);
    }
  }
  walk(source, (node) => {
    note(`${kindKey}${node.kind}`, node);
    for (const [key, at] of usesOf(node, own)) {
      note(key, at);
    }
  });
}

function usesAt(root: string, ref: string): Uses {
  const listed = run(root, [
    'git',
    'ls-tree',
    '-r',
    '--name-only',
    ref,
  ]).out;
  const files = listed
    .split('\n')
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('fixtures/'));
  const uses: Uses = new Map();
  for (const file of files) {
    record(
      uses,
      file,
      run(root, [
        'git',
        'show',
        `${ref}:${file}`,
      ]).out,
    );
  }
  return uses;
}

function labelOf(key: string): string | undefined {
  return key.startsWith(kindKey)
    ? syntaxLabel(Number(key.slice(kindKey.length)))
    : key;
}

function unnamed(
  firsts: [
    string,
    string,
  ][],
): string[] {
  return firsts
    .filter(([key]) => labelOf(key) === undefined)
    .map(([key, at]) => {
      const name = syntaxName(Number(key.slice(kindKey.length)));
      return `name ${name} (at ${at}) in checks/first-labels.json`;
    });
}

export function firstUses(root: string, base: string): string {
  const before = usesAt(root, base);
  const firsts = [
    ...usesAt(root, 'HEAD'),
  ].filter(([key]) => !before.has(key));
  const missing = unnamed(firsts);
  if (missing.length > 0) {
    throw new IgorError('checks', missing.join('; '));
  }
  const lines = firsts.map(([key, at]) => `- ${labelOf(key)} at \`${at}\``);
  return lines.length === 0
    ? '🆕 First use in this codebase: none'
    : `🆕 First use in this codebase:\n\n${lines.join('\n')}`;
}
