import { basename } from 'node:path';
import { run } from './run.ts';

const ruleFiles = [
  'AGENTS.md',
  'CLAUDE.md',
];

export function isRuleFile(path: string): boolean {
  return ruleFiles.includes(basename(path));
}

export function rulesChanged(dir: string): string[] {
  const status = run(dir, [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    ...ruleFiles.map((name) => `:(glob)**/${name}`),
  ]);
  return status.out
    .split('\n')
    .filter(Boolean)
    .map((line) => line.replace(/^\S+\s+/, ''));
}

export function rulesRefusal(files: string[]): string {
  return [
    `Builds can't change the project's rules: ${files.join(', ')}.`,
    'Put each back with `git checkout HEAD -- <file>`, or delete it if it',
    'is new. If the rules need to change, say so in your summary.',
  ].join(' ');
}
