import { IgorError } from '../src/errors/index.ts';
import type { Check } from './files.ts';
import { listFiles } from './files.ts';

const name = 'file-types';

const types = [
  'conf',
  'json',
  'jsonl',
  'lock',
  'md',
  'sql',
  'toml',
  'ts',
  'yml',
];

const bare = [
  '.githooks/commit-msg',
  '.githooks/pre-commit',
  '.githooks/pre-push',
  '.gitignore',
  'LICENSE',
];

const scripts = [
  'install.sh',
];

const markdown = [
  'docs/test-first.md',
  'AGENTS.md',
  'README.md',
  'TODO.md',
  'docs/workflow.md',
  'src/briefs/build.md',
  'src/briefs/onboard.md',
  'src/briefs/review.md',
  'docs/skills.md',
  'skills/design/SKILL.md',
  'skills/plan/SKILL.md',
  'skills/review/SKILL.md',
  'skills/tdd/SKILL.md',
];

function typeOf(file: string): string | undefined {
  const base = file.split('/').at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1) : undefined;
}

function problem(file: string): string | undefined {
  if (file.startsWith('skills/') && !markdown.includes(file)) {
    return 'only reviewed skill files are allowed';
  }
  const type = typeOf(file);
  if (scripts.includes(file)) {
    return undefined;
  }
  if (type === undefined) {
    return bare.includes(file)
      ? undefined
      : 'a file with no type, not on the list in file-types.ts';
  }
  if (!types.includes(type)) {
    return `.${type} files are not allowed; the types are in file-types.ts`;
  }
  if (type === 'md' && !markdown.includes(file)) {
    return 'a markdown file not on the list in file-types.ts';
  }
  return undefined;
}

function ignored(root: string, files: string[]): Set<string> {
  const ran = Bun.spawnSync(
    [
      'git',
      'check-ignore',
      '--stdin',
    ],
    {
      cwd: root,
      stdin: Buffer.from(files.join('\n')),
    },
  );
  if (ran.exitCode > 1) {
    throw new IgorError('checks', ran.stderr.toString().trim());
  }
  return new Set(ran.stdout.toString().split('\n').filter(Boolean));
}

export const fileTypes: Check = {
  name,
  run: async (root) => {
    const files = await listFiles(root);
    const skip = ignored(root, files);
    return files
      .filter((file) => !skip.has(file))
      .flatMap((file) => {
        const message = problem(file);
        return message === undefined
          ? []
          : [
              {
                file,
                message,
                check: name,
                line: 1,
              },
            ];
      });
  },
};
