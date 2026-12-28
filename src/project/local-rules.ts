import { existsSync, readFileSync } from 'node:fs';

export function localRules(file: string | undefined): string {
  if (file === undefined || !existsSync(file)) {
    return '';
  }
  return [
    '',
    '',
    "## This project's rules",
    '',
    'The operator keeps these rules on this machine, outside the repo.',
    "Follow them as you would the repo's own AGENTS.md.",
    '',
    readFileSync(file, 'utf8').trim(),
  ].join('\n');
}
