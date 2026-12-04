import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type Shipped = { ok: true; sha: string } | { ok: false; output: string };

export type DiffStat = {
  added: number;
  files: number;
  removed: number;
  testFiles: string[];
};

type Ran = { ok: boolean; out: string };

export function withoutGitVars(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
}

function run(dir: string, args: string[]): Ran {
  const ran = Bun.spawnSync(['git', '-C', dir, ...args], {
    env: withoutGitVars(),
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const out = `${ran.stdout.toString()}${ran.stderr.toString()}`.trim();
  return { out, ok: ran.exitCode === 0 };
}

export function gitOutput(dir: string, args: string[]): string | undefined {
  const ran = Bun.spawnSync(['git', '-C', dir, ...args], {
    env: withoutGitVars(),
  });
  return ran.exitCode === 0 ? ran.stdout.toString() : undefined;
}

export function createWorktree(
  repo: string,
  stateDir: string,
  itemId: number,
  base: string,
): { branch: string; path: string } {
  const branch = `igor/${itemId}`;
  const path = join(stateDir, 'worktrees', String(itemId));
  if (!existsSync(path)) {
    const hasBranch = run(repo, [
      'rev-parse',
      '--verify',
      '--quiet',
      branch,
    ]).ok;
    const add = hasBranch ? [path, branch] : ['-b', branch, path, base];
    run(repo, ['worktree', 'add', '-q', ...add]);
  }
  return { branch, path };
}

function isTestFile(file: string): boolean {
  return /\.test\./.test(file) || /(^|\/)tests?\//.test(file);
}

export function diffStat(repo: string, base: string, branch: string): DiffStat {
  const rows = run(repo, [
    'diff',
    '--numstat',
    '--no-renames',
    `${base}...${branch}`,
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((r) => r.split('\t'));
  return {
    added: rows.reduce((n, r) => n + (Number(r[0]) || 0), 0),
    files: rows.length,
    removed: rows.reduce((n, r) => n + (Number(r[1]) || 0), 0),
    testFiles: rows.map((r) => r[2] ?? '').filter(isTestFile),
  };
}

function checkedOutAt(repo: string, branch: string): string | undefined {
  const blocks = run(repo, ['worktree', 'list', '--porcelain']).out.split(
    '\n\n',
  );
  const found = blocks.find((b) =>
    b.split('\n').includes(`branch refs/heads/${branch}`),
  );
  return found?.split('\n')[0]?.replace(/^worktree /, '');
}

function shipWorktree(
  repo: string,
  stateDir: string,
  base: string,
): Ran & { path: string } {
  const path = join(
    stateDir,
    'worktrees',
    `ship-${Bun.hash(repo).toString(16)}`,
  );
  const ran = existsSync(path)
    ? run(path, ['checkout', '-q', '--detach', base])
    : run(repo, ['worktree', 'add', '-q', '--detach', path, base]);
  return { ...ran, path };
}

function base(
  repo: string,
  into: string,
): { hasOrigin: boolean; ran: Ran; ref: string } {
  const hasOrigin = run(repo, ['remote', 'get-url', 'origin']).ok;
  if (!hasOrigin) {
    const at = checkedOutAt(repo, into);
    const ran = at
      ? { ok: false, out: `${into} is checked out at ${at}` }
      : { ok: true, out: '' };
    return { hasOrigin, ran, ref: into };
  }
  return {
    hasOrigin,
    ran: run(repo, ['fetch', '-q', 'origin', into]),
    ref: `origin/${into}`,
  };
}

function identity(repo: string): string[] {
  if (run(repo, ['config', 'user.email']).ok) {
    return [];
  }
  return ['-c', 'user.name=Igor', '-c', 'user.email=noreply@igor.bot'];
}

export function shipBranch(
  repo: string,
  stateDir: string,
  branch: string,
  into: string,
): Shipped {
  const from = base(repo, into);
  const old = run(repo, ['rev-parse', from.ref]).out;
  if (!from.ran.ok) {
    return { ok: false, output: from.ran.out };
  }
  const wt = shipWorktree(repo, stateDir, from.ref);
  if (!wt.ok) {
    return { ok: false, output: wt.out };
  }
  const message = `Merge ${branch} into ${into}`;
  const merge = ['merge', '--no-ff', '--no-edit', '-m', message, branch];
  const merged = run(wt.path, [...identity(repo), ...merge]);
  if (!merged.ok) {
    run(wt.path, ['merge', '--abort']);
    return { ok: false, output: merged.out };
  }
  const sha = run(wt.path, ['rev-parse', 'HEAD']).out;
  const published = from.hasOrigin
    ? run(wt.path, ['push', '-q', 'origin', `HEAD:refs/heads/${into}`])
    : run(repo, ['update-ref', `refs/heads/${into}`, sha, old]);
  return published.ok
    ? { sha, ok: true }
    : { ok: false, output: published.out };
}
