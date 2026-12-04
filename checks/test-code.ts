import ts from 'typescript';
import { parse, walk } from './code.ts';

export type TestCode = {
  checks: string[];
  text: string;
};

export function isTestCall(node: ts.CallExpression): boolean {
  const callee = ts.isPropertyAccessExpression(node.expression)
    ? node.expression.expression
    : node.expression;
  return (
    ts.isIdentifier(callee)
    && [
      'it',
      'test',
    ].includes(callee.text)
  );
}

function checksIn(node: ts.Node): string[] {
  const found: string[] = [];
  walk(node, (n) => {
    const text = n.getText().replace(/\s+/g, ' ');
    const isCheck =
      ts.isExpressionStatement(n) && /^(await )?expect\(/.test(text);
    if (isCheck) {
      found.push(text);
    }
  });
  return found;
}

export function testsIn(text: string): Map<string, TestCode> {
  const found = new Map<string, TestCode>();
  walk(parse(text), (node) => {
    const title = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    const isTitled =
      title !== undefined
      && ts.isCallExpression(node)
      && isTestCall(node)
      && ts.isStringLiteralLike(title);
    if (isTitled) {
      found.set(title.text, {
        checks: node.arguments.slice(1).flatMap(checksIn),
        text: node.getText(),
      });
    }
  });
  return found;
}

export function checkKey(check: string): string {
  return check.replace(/\s+/g, '');
}

export function sharedChecks(from: TestCode, to: TestCode): number {
  if (from.checks.length === 0) {
    return 0;
  }
  const keys = new Set(to.checks.map(checkKey));
  const kept = from.checks.filter((c) => keys.has(checkKey(c))).length;
  return kept / from.checks.length;
}
