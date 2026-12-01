import { join } from 'node:path';
import { depsAllowlist } from './deps-allowlist.ts';
import type { Check } from './files.ts';
import { importBoundaries } from './import-boundaries.ts';
import { lineLength } from './line-length.ts';
import { noBareJsonParse } from './no-bare-json-parse.ts';
import { noComments } from './no-comments.ts';
import { noNewMarkdown } from './no-new-markdown.ts';
import { noRawError } from './no-raw-error.ts';
import { sqlNamedParams } from './sql-named-params.ts';

export const checks: Check[] = [
  noComments,
  depsAllowlist,
  noNewMarkdown,
  importBoundaries,
  lineLength,
  noBareJsonParse,
  sqlNamedParams,
  noRawError,
];

if (import.meta.main) {
  const root = join(import.meta.dir, '..');
  const findings = (await Promise.all(checks.map((c) => c.run(root)))).flat();
  for (const f of findings) {
    console.error(`${f.file}:${f.line} ${f.check}: ${f.message}`);
  }
  process.exit(findings.length > 0 ? 1 : 0);
}
