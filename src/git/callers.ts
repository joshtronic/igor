import { diffRows, gitOutput } from './run.ts';

export type Callers = {
  at: string[];
  name: string;
};

const keywords = new Set([
  'catch',
  'def',
  'fn',
  'for',
  'func',
  'function',
  'if',
  'return',
  'switch',
  'while',
]);

export function nameIn(header: string): string | undefined {
  return [
    ...header.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g),
  ]
    .map((found) => found[1] ?? '')
    .find((name) => !keywords.has(name));
}

export function changedFunctions(
  repo: string,
  base: string,
  branch: string,
): Map<string, string> {
  const named = new Map<string, string>();
  for (const [row = ''] of diffRows(repo, '-U0', `${base}...${branch}`)) {
    const header = /^@@ [^@]+ @@ (.+)$/.exec(row)?.[1]?.trim() ?? '';
    const name = nameIn(header);
    if (name !== undefined && !named.has(name)) {
      named.set(name, header);
    }
  }
  return named;
}

export function callersIn(dir: string, named: Map<string, string>): Callers[] {
  return [
    ...named,
  ].map(([name, header]) => ({
    name,
    at: (
      gitOutput(dir, [
        'grep',
        '-n',
        '-w',
        '-F',
        '-e',
        name,
      ]) ?? ''
    )
      .split('\n')
      .map((hit) => /^([^:]+:\d+):(.*)$/.exec(hit))
      .filter((hit) => hit !== null && hit[2]?.trim() !== header)
      .map((hit) => hit?.[1] ?? ''),
  }));
}
