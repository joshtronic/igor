import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { withoutGitVars } from '../git/index.ts';
import { parseJson } from '../json/index.ts';

export type Audit = {
  advisories: string[];
  argv: string[];
  lockfile: string;
  output: string;
  status: 'failed' | 'ran' | 'skipped';
};

type Ran = {
  isOk: boolean;
  out: string;
};

export type AuditDeps = {
  exists: (path: string) => boolean;
  run: (argv: string[], cwd: string) => Ran;
  which: (bin: string) => string | null;
};

const auditors = [
  {
    argv: [
      'bun',
      'audit',
      '--json',
    ],
    lockfile: 'bun.lock',
  },
  {
    argv: [
      'npm',
      'audit',
      '--json',
    ],
    lockfile: 'package-lock.json',
  },
  {
    argv: [
      'composer',
      'audit',
      '--format=json',
    ],
    lockfile: 'composer.lock',
  },
];

function runFor(timeout: number): AuditDeps['run'] {
  return (argv, cwd) => {
    try {
      const ran = Bun.spawnSync(argv, {
        cwd,
        timeout,
        env: withoutGitVars(),
        stderr: 'pipe',
        stdout: 'pipe',
      });
      return ran.exitedDueToTimeout
        ? {
            isOk: false,
            out: `timed out after ${timeout / 1_000}s`,
          }
        : {
            isOk: true,
            out: ran.stdout.toString(),
          };
    } catch (error) {
      return {
        isOk: false,
        out: error instanceof Error ? error.message : String(error),
      };
    }
  };
}

export function auditDeps(timeout = 120_000): AuditDeps {
  return {
    exists: existsSync,
    run: runFor(timeout),
    which: (bin) => Bun.which(bin),
  };
}

export function advisoryIds(text: string): string[] {
  const found = text.match(
    /\b(?:GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,})\b/g,
  );
  return [
    ...new Set(found ?? []),
  ].sort();
}

function jsonProblem(text: string): string | undefined {
  try {
    parseJson(text, 'the audit output');
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function runAudits(dir: string, deps = auditDeps()): Audit[] {
  return auditors
    .filter((a) => deps.exists(join(dir, a.lockfile)))
    .map(({ argv, lockfile }): Audit => {
      const base = {
        argv,
        lockfile,
        advisories: [],
        output: '',
      };
      if (!deps.which(argv[0] ?? '')) {
        return {
          ...base,
          status: 'skipped',
        };
      }
      const { isOk, out: output } = deps.run(argv, dir);
      const problem = isOk ? jsonProblem(output) : output;
      if (problem !== undefined) {
        return {
          ...base,
          output: problem,
          status: 'failed',
        };
      }
      return {
        ...base,
        output,
        advisories: advisoryIds(output),
        status: 'ran',
      };
    });
}

export function auditContext(audits: Audit[]): string {
  return audits
    .map(
      (audit) =>
        `## ${audit.argv.join(' ')} (${audit.status})\n\n`
        + audit.output.slice(0, 20_000),
    )
    .join('\n\n');
}

export function auditedIds(audits: Audit[]): string[] {
  return audits.flatMap((audit) => audit.advisories);
}
