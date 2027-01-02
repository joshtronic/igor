import { noUnreadableArrayDestructuring } from './array-skips.ts';
import { booleanNames } from './boolean-names.ts';
import { caughtErrors } from './caught-errors.ts';
import { commitMessages } from './commit-messages.ts';
import { depsAllowlist } from './deps-allowlist.ts';
import { fileNames } from './file-names.ts';
import { fileTypes } from './file-types.ts';
import type { Check, Finding, Report } from './files.ts';
import { fillerTestNames } from './filler-test-names.ts';
import { functionBlankLines } from './function-blank-lines.ts';
import { importBoundaries } from './import-boundaries.ts';
import { lineLength } from './line-length.ts';
import { noBareJsonParse } from './no-bare-json-parse.ts';
import { noCasts } from './no-casts.ts';
import { noClones } from './no-clones.ts';
import { noComments } from './no-comments.ts';
import { noExportAliases } from './no-export-aliases.ts';
import { noFinally } from './no-finally.ts';
import { noRawError } from './no-raw-error.ts';
import { oneLetterNames } from './one-letter-names.ts';
import { preferIncludes } from './prefer-includes.ts';
import { sortedObjectKeys } from './sorted-object-keys.ts';
import { sortedTypeMembers } from './sorted-type-members.ts';
import { sqlNamedParams } from './sql-named-params.ts';
import type { Suppression } from './suppressions.ts';
import { findSuppressions } from './suppressions.ts';
import { topLevelBlankLines } from './top-level-blank-lines.ts';

export const checks: Check[] = [
  noComments,
  noExportAliases,
  depsAllowlist,
  fileTypes,
  importBoundaries,
  lineLength,
  noBareJsonParse,
  sqlNamedParams,
  noRawError,
  noUnreadableArrayDestructuring,
  noCasts,
  preferIncludes,
  functionBlankLines,
  sortedTypeMembers,
  sortedObjectKeys,
  topLevelBlankLines,
  fileNames,
  noClones,
  booleanNames,
  oneLetterNames,
  caughtErrors,
  noFinally,
  fillerTestNames,
  commitMessages,
];

type Result = {
  findings: Finding[];
  suppressions: Suppression[];
};

export async function runAll(root: string): Promise<Result> {
  const raw = (await Promise.all(checks.map((c) => c.run(root)))).flat();
  const suppressions = await findSuppressions(root);
  function willSuppress(suppression: Suppression, finding: Finding): boolean {
    return (
      suppression.check === finding.check
      && suppression.file === finding.file
      && suppression.line === finding.line
    );
  }
  const findings = raw.filter(
    (f) => !suppressions.some((s) => willSuppress(s, f)),
  );
  const used = suppressions.filter((s) => raw.some((f) => willSuppress(s, f)));
  const unused = suppressions
    .filter((s) => !used.includes(s))
    .map((s) => ({
      check: 'suppressions',
      file: s.file,
      line: s.line - 1,
      message: `allow ${s.check} suppresses nothing; remove it`,
    }));
  return {
    findings: [
      ...findings,
      ...unused,
    ],
    suppressions: used,
  };
}

export function report({ findings, suppressions }: Result): Report {
  return {
    code: findings.length > 0 ? 1 : 0,
    stderr: findings.map((f) => `${f.file}:${f.line} ${f.check}: ${f.message}`),
    stdout: suppressions.map(
      (s) => `allowed ${s.file}:${s.line} ${s.check}: ${s.reason}`,
    ),
  };
}
