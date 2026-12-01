import { join } from 'node:path';
import { parseJson } from '../src/json/index.ts';
import approved from './approved-deps.json';
import { type Check, type Finding, lineOf } from './files.ts';

const name = 'deps-allowlist';

const sections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

export const depsAllowlist: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    const direct = new Set(approved.direct);
    const anywhere = new Set([...approved.direct, ...approved.transitive]);

    const pkgFile = Bun.file(join(root, 'package.json'));
    if (await pkgFile.exists()) {
      const text = await pkgFile.text();
      // allow no-casts: only the dependency sections are read, as names
      const pkg = parseJson(text, 'package.json') as Record<
        string,
        Record<string, string> | undefined
      >;
      for (const section of sections) {
        for (const dep of Object.keys(pkg[section] ?? {})) {
          if (direct.has(dep)) {
            continue;
          }
          findings.push({
            check: name,
            file: 'package.json',
            line: lineOf(text, text.indexOf(`"${dep}"`)),
            message: `${dep} is not an approved dependency`,
          });
        }
      }
    }

    const lockFile = Bun.file(join(root, 'bun.lock'));
    if (await lockFile.exists()) {
      const text = await lockFile.text();
      for (const match of text.matchAll(/^ {4}"([^"]+)": \[/gm)) {
        const dep = match[1];
        if (dep === undefined || anywhere.has(dep)) {
          continue;
        }
        findings.push({
          check: name,
          file: 'bun.lock',
          line: lineOf(text, match.index ?? 0),
          message: `${dep} is not an approved dependency`,
        });
      }
    }

    return findings;
  },
};
