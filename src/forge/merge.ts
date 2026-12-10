import { isRecord, parseJson } from '../json/index.ts';
import { gh } from './github.ts';

export type Checks =
  | {
      names: string[];
      state: 'pass';
    }
  | {
      state: 'pending';
    }
  | {
      names: string[];
      state: 'fail';
    }
  | {
      out: string;
      state: 'unknown';
    };

export type Merged =
  | {
      ok: true;
      sha?: string;
    }
  | {
      ok: false;
      out: string;
      refused: boolean;
    };

const methods = [
  [
    'mergeCommitAllowed',
    '--merge',
  ],
  [
    'squashMergeAllowed',
    '--squash',
  ],
  [
    'rebaseMergeAllowed',
    '--rebase',
  ],
] as const;

function parsed(out: string, what: string): unknown {
  return /^[[{]/.test(out) ? parseJson(out, what) : undefined;
}

export function mergeMethod(bin: string, repo: string): string | Merged {
  const ran = gh(bin, repo, [
    'repo',
    'view',
    '--json',
    methods.map(([field]) => field).join(','),
  ]);
  const allowed = parsed(ran.out, 'gh repo view');
  const found = isRecord(allowed)
    ? methods.find(([field]) => allowed[field] === true)
    : undefined;
  return ran.ok && found
    ? found[1]
    : {
        ok: false,
        out: ran.out,
        refused: false,
      };
}

function bucketsOf(list: unknown[]): Checks {
  const checks = list.filter(isRecord);
  const failing = checks
    .filter((c) =>
      [
        'fail',
        'cancel',
      ].includes(String(c.bucket)),
    )
    .map((c) => String(c.name));
  if (failing.length > 0) {
    return {
      names: failing,
      state: 'fail',
    };
  }
  return checks.some((c) => c.bucket === 'pending')
    ? {
        state: 'pending',
      }
    : {
        names: checks.map((c) => String(c.name)),
        state: 'pass',
      };
}

export function prChecks(bin: string, repo: string, prNumber: number): Checks {
  const ran = gh(bin, repo, [
    'pr',
    'checks',
    String(prNumber),
    '--json',
    'name,bucket',
  ]);
  const list = parsed(ran.out, 'gh pr checks');
  if (Array.isArray(list)) {
    return bucketsOf(list);
  }
  return ran.out.includes('no checks reported')
    ? {
        names: [],
        state: 'pass',
      }
    : {
        out: ran.out,
        state: 'unknown',
      };
}

function mergeCommit(
  bin: string,
  repo: string,
  prNumber: number,
): string | undefined {
  const ran = gh(bin, repo, [
    'pr',
    'view',
    String(prNumber),
    '--json',
    'mergeCommit',
  ]);
  const view = parsed(ran.out, 'gh pr view');
  const commit = isRecord(view) ? view.mergeCommit : undefined;
  return isRecord(commit) && typeof commit.oid === 'string'
    ? commit.oid
    : undefined;
}

export function mergePr(
  bin: string,
  repo: string,
  prNumber: number,
  head: string,
): Merged {
  const method = mergeMethod(bin, repo);
  if (typeof method !== 'string') {
    return method;
  }
  const merged = gh(bin, repo, [
    'pr',
    'merge',
    String(prNumber),
    method,
    '--match-head-commit',
    head,
  ]);
  if (!merged.ok) {
    return {
      ok: false,
      out: merged.out,
      refused: true,
    };
  }
  const sha = mergeCommit(bin, repo, prNumber);
  return sha
    ? {
        sha,
        ok: true,
      }
    : {
        ok: true,
      };
}
