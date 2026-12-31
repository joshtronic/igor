import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Forge } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import type { ProjectConfig } from './index.ts';

function defaultBranchOf(repo: string): string {
  const origin = gitOutput(repo, [
    'symbolic-ref',
    '--short',
    'refs/remotes/origin/HEAD',
  ])?.trim();
  if (origin) {
    return origin.replace(/^origin\//, '');
  }
  return (
    gitOutput(repo, [
      'symbolic-ref',
      '--short',
      'HEAD',
    ])?.trim() ?? 'main'
  );
}

export function writeConfig(file: string, repo: string, forge: Forge): void {
  if (existsSync(file)) {
    return;
  }
  const isLocal = !file.startsWith(join(repo, '.igor'));
  const config: Omit<ProjectConfig, 'gates' | 'merge' | 'waitingCap'> & {
    repo?: string;
  } = {
    forge,
    allowHosts: [],
    checks: [],
    defaultBranch: defaultBranchOf(repo),
    workflow: 'change',
    ...(isLocal
      ? {
          repo,
        }
      : {}),
  };
  mkdirSync(dirname(file), {
    recursive: true,
  });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}
