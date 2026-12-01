import { join } from 'node:path';
import { depsAllowlist } from './deps-allowlist.ts';
import type { Check, Finding } from './files.ts';
import { functionBlankLines } from './function-blank-lines.ts';
import { importBoundaries } from './import-boundaries.ts';
import { lineLength } from './line-length.ts';
import { noBareJsonParse } from './no-bare-json-parse.ts';
import { noCasts } from './no-casts.ts';
import { noComments } from './no-comments.ts';
import { noNewMarkdown } from './no-new-markdown.ts';
import { noRawError } from './no-raw-error.ts';
import { preferIncludes } from './prefer-includes.ts';
import { sortedTypeMembers } from './sorted-type-members.ts';
import { sqlNamedParams } from './sql-named-params.ts';
import { findSuppressions, type Suppression } from './suppressions.ts';

export const checks: Check[] = [
  noComments,
  depsAllowlist,
  noNewMarkdown,
  importBoundaries,
  lineLength,
  noBareJsonParse,
  sqlNamedParams,
  noRawError,
  noCasts,
  preferIncludes,
  functionBlankLines,
  sortedTypeMembers,
];

export async function runAll(
  root: string,
): Promise<{ findings: Finding[]; suppressions: Suppression[] }> {
  const raw = (await Promise.all(checks.map((c) => c.run(root)))).flat();
  const suppressions = await findSuppressions(root);
  function silences(s: Suppression, f: Finding): boolean {
    return s.check === f.check && s.file === f.file && s.line === f.line;
  }
  const findings = raw.filter((f) => !suppressions.some((s) => silences(s, f)));
  const used = suppressions.filter((s) => raw.some((f) => silences(s, f)));
  const unused = suppressions
    .filter((s) => !used.includes(s))
    .map((s) => ({
      check: 'suppressions',
      file: s.file,
      line: s.line - 1,
      message: `allow ${s.check} silences nothing; remove it`,
    }));
  return { findings: [...findings, ...unused], suppressions: used };
}

if (import.meta.main) {
  const { findings, suppressions } = await runAll(join(import.meta.dir, '..'));

  for (const s of suppressions) {
    console.log(`allowed ${s.file}:${s.line} ${s.check}: ${s.reason}`);
  }

  for (const f of findings) {
    console.error(`${f.file}:${f.line} ${f.check}: ${f.message}`);
  }

  process.exit(findings.length > 0 ? 1 : 0);
}
