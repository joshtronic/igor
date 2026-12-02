import { type Check, listFiles } from './files.ts';

const name = 'no-new-markdown';

export const noNewMarkdown: Check = {
  name,
  run: async (root) =>
    (await listFiles(root))
      .filter((file) => file.endsWith('.md') && file !== 'README.md')
      .map((file) => ({
        file,
        check: name,
        line: 1,
        message: 'markdown other than README.md',
      })),
};
