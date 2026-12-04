import { join } from 'node:path';
import { parseJson } from '../src/json/index.ts';
import approved from './approved-deps.json';
import type { Check, Finding } from './files.ts';
import { lineOf } from './files.ts';

const name = 'deps-allowlist';

const sections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

const direct = new Set(approved.direct);

const anywhere = new Set([
  ...approved.direct,
  ...approved.transitive,
]);

function unapproved(file: string, line: number, dep: string): Finding {
  return {
    file,
    line,
    check: name,
    message: `${dep} is not an approved dependency`,
  };
}

async function read(root: string, file: string): Promise<string> {
  const handle = Bun.file(join(root, file));
  return (await handle.exists()) ? handle.text() : '';
}

function packageFindings(text: string): Finding[] {
  if (text === '') {
    return [];
  }
  // allow no-casts: only the dependency sections are read, as names
  const pkg = parseJson(text, 'package.json') as Record<
    string,
    Record<string, string> | undefined
  >;
  return sections
    .flatMap((section) => Object.keys(pkg[section] ?? {}))
    .filter((dep) => !direct.has(dep))
    .map((dep) =>
      unapproved('package.json', lineOf(text, text.indexOf(`"${dep}"`)), dep),
    );
}

function lockFindings(text: string): Finding[] {
  return [
    ...text.matchAll(/^ {4}"([^"]+)": \[/gm),
  ].flatMap((match) => {
    const dep = match[1];
    if (dep === undefined || anywhere.has(dep)) {
      return [];
    }
    return [
      unapproved('bun.lock', lineOf(text, match.index ?? 0), dep),
    ];
  });
}

export const depsAllowlist: Check = {
  name,
  run: async (root) => [
    ...packageFindings(await read(root, 'package.json')),
    ...lockFindings(await read(root, 'bun.lock')),
  ],
};
