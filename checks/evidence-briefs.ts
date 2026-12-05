import { run } from './evidence-run.ts';
import { fence } from './evidence-text.ts';

const briefs = 'src/briefs/*.md';

const marks: Record<string, string> = {
  A: '➕',
  D: '➖',
  M: '✏️',
  R: '🔁',
};

function row(line: string): string {
  const [status = '', from = '', to] = line.split('\t');
  const kind = status.charAt(0);
  const paths = to === undefined ? `\`${from}\`` : `\`${from}\` → \`${to}\``;
  return `- ${marks[kind] ?? kind} ${paths}`;
}

export function briefChanges(root: string, base: string): string {
  const range = `${base}...HEAD`;
  const names = run(root, [
    'git',
    'diff',
    '-M',
    '--name-status',
    range,
    '--',
    briefs,
  ]).out;
  const rows = names.split('\n').filter(Boolean).map(row);
  if (rows.length === 0) {
    return '📝 Briefs changed: none';
  }
  const diff = run(root, [
    'git',
    'diff',
    '-M',
    range,
    '--',
    briefs,
  ]).out.trimEnd();
  return [
    `📝 Briefs changed:\n\n${rows.join('\n')}`,
    '<details><summary>Brief diff</summary>',
    `${fence}diff\n${diff}\n${fence}`,
    '</details>',
  ].join('\n\n');
}
