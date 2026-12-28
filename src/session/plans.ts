import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitOutput } from '../git/index.ts';

export const plansDir = '.igor-plans';

export function ignorePlans(worktree: string): void {
  const common =
    gitOutput(worktree, [
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    ])?.trim() ?? join(worktree, '.git');
  const info = join(common, 'info');
  const exclude = join(info, 'exclude');
  const line = `/${plansDir}/`;
  mkdirSync(info, {
    recursive: true,
  });
  const listed = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  if (!listed.split('\n').includes(line)) {
    const gap = listed === '' || listed.endsWith('\n') ? '' : '\n';
    appendFileSync(exclude, `${gap}${line}\n`);
  }
}
