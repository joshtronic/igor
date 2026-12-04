import type { Check } from './files.ts';
import { listFiles } from './files.ts';

const name = 'no-new-markdown';

const allowed = [
  'AGENTS.md',
  'README.md',
];

export const noNewMarkdown: Check = {
  name,
  run: async (root) =>
    (await listFiles(root))
      .filter((file) => file.endsWith('.md') && !allowed.includes(file))
      .map((file) => ({
        file,
        check: name,
        line: 1,
        message: 'markdown other than README.md and AGENTS.md',
      })),
};
