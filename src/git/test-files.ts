import { diffRows } from './run.ts';

const named = [
  /\.(test|spec)\.[^/]+$/,
  /_(test|spec)\.[^/]+$/,
  /(^|\/)test_[^/]+$/,
  /(^|\/)(tests?|spec|__tests__)\//,
  /Tests?\.(java|kt|cs|swift|scala)$/,
];

export function isTestFile(file: string): boolean {
  return named.some((pattern) => pattern.test(file));
}

export type TestFiles = {
  added: string[];
  touched: string[];
};

function withCodes(rows: string[][], codes: string[]): string[] {
  return rows
    .filter(([code = '']) => codes.includes(code))
    .map(([, file = '']) => file);
}

export function testsIn(repo: string, base: string, branch: string): TestFiles {
  const rows = diffRows(repo, '--name-status', `${base}...${branch}`).filter(
    ([, file = '']) => isTestFile(file),
  );
  return {
    added: withCodes(rows, [
      'A',
    ]),
    touched: withCodes(rows, [
      'A',
      'M',
    ]),
  };
}
