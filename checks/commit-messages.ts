import { realpathSync } from 'node:fs';
import { gitOutput } from '../src/git/index.ts';
import type { Check, Finding } from './files.ts';

type Problem = {
  line: number;
  message: string;
};

const name = 'commit-messages';

const types = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];

const header = new RegExp(
  `^(${types.join('|')})(\\([a-z0-9-]+\\))?!?: (\\S.*)$`,
);

function subjectProblems(subject: string): string[] {
  const summary = header.exec(subject)?.[3];
  if (summary === undefined) {
    return [
      `subject should read type(scope): summary; types are ${types.join(', ')}`,
    ];
  }
  const rules: [
    boolean,
    string,
  ][] = [
    [
      subject.length > 50,
      `subject is ${subject.length} characters; the limit is 50`,
    ],
    [
      /^[A-Z]/.test(summary),
      'summary starts with a capital letter',
    ],
    [
      summary.endsWith('.'),
      'summary ends with a period',
    ],
  ];
  return rules.filter(([broken]) => broken).map(([, message]) => message);
}

function isTooLong(text: string): boolean {
  return text.length > 72 && /\s/.test(text.trim());
}

export function commitProblems(message: string): Problem[] {
  const [subject = '', ...body] = message.trimEnd().split('\n');
  const found = subjectProblems(subject).map((m) => ({
    line: 1,
    message: m,
  }));
  if (body.length > 0 && body[0] !== '') {
    found.push({
      line: 2,
      message: 'leave a blank line after the subject',
    });
  }
  body.forEach((text, i) => {
    if (/^Co-authored-by:/i.test(text)) {
      found.push({
        line: i + 2,
        message: 'co-author attribution is not allowed',
      });
    }
    if (isTooLong(text)) {
      found.push({
        line: i + 2,
        message: `${text.length} characters; body lines stop at 72`,
      });
    }
  });
  return found;
}

function isRepoRoot(root: string): boolean {
  const top = gitOutput(root, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  return top !== undefined && realpathSync(top) === realpathSync(root);
}

export function commitsSince(root: string, base: string): Finding[] {
  const range = [
    '--no-merges',
    '--format=%h%x00%B%x01',
    `${base}..HEAD`,
  ];
  const log = gitOutput(root, [
    'log',
    ...range,
  ]);
  if (log === undefined) {
    return [
      {
        check: name,
        file: 'git',
        line: 1,
        message: `no ${base} to compare commits against`,
      },
    ];
  }
  return log.split('\x01').flatMap((entry) => {
    const [sha, message = ''] = entry.trimStart().split('\x00');
    return sha
      ? commitProblems(message).map((p) => ({
          ...p,
          check: name,
          file: `commit ${sha}`,
        }))
      : [];
  });
}

export function isMerging(root: string): boolean {
  return (
    gitOutput(root, [
      'rev-parse',
      '--quiet',
      '--verify',
      'MERGE_HEAD',
    ]) !== undefined
  );
}

export function cleanMessage(raw: string): string {
  const [kept = ''] = raw.split(/^# -+ >8 -+$/m);
  return kept
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .trim();
}

export const commitMessages: Check = {
  name,
  run: (root) =>
    Promise.resolve(isRepoRoot(root) ? commitsSince(root, 'origin/main') : []),
};
