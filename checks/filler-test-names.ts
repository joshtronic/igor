import ts from 'typescript';
import { nodeCheck } from './code.ts';
import { isTestCall } from './test-code.ts';

const filler =
  /\b(for real|actually|really|properly|correctly|truly|genuinely)\b/i;

function hasFiller(node: ts.Node): boolean {
  if (!(ts.isCallExpression(node) && isTestCall(node))) {
    return false;
  }
  const title = node.arguments[0];
  return (
    title !== undefined
    && ts.isStringLiteralLike(title)
    && filler.test(title.text)
  );
}

export const fillerTestNames = nodeCheck({
  matches: hasFiller,
  message: 'a test name says what the code does; drop the filler word',
  name: 'filler-test-names',
});
