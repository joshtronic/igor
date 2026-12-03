import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withoutGit } from '../evidence-run.ts';

const made: string[] = [];

const settings = [
  'commit.gpgsign=false',
  'core.hooksPath=/dev/null',
  'init.defaultBranch=main',
  'user.email=test@example.com',
  'user.name=test',
].flatMap((s) => ['-c', s]);

export function git(dir: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-C', dir, ...settings, ...args], {
    env: withoutGit(),
  });
  return run.stdout.toString().trim();
}

export function scratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-repo-'));
  made.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'Old history is not checked');
  return dir;
}

export function removeScratchRepos(): void {
  for (const dir of made.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
}
