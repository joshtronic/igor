import { type Check, listFiles } from './files.ts';

const name = 'no-new-markdown';

const allowed = ['README.md', 'docs/backlog.md'];

export const noNewMarkdown: Check = {
  name,
  run: async (root) =>
    (await listFiles(root))
      .filter((file) => file.endsWith('.md') && !allowed.includes(file))
      .map((file) => ({
        check: name,
        file,
        line: 1,
        message: 'markdown outside README.md and docs/backlog.md',
      })),
};
