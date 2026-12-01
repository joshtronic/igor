import { type Check, listFiles } from './files.ts';

const name = 'no-new-markdown';

function allowed(file: string): boolean {
  return (
    file === 'README.md'
    || file === 'docs/backlog.md'
    || file.startsWith('docs/superpowers/')
  );
}

export const noNewMarkdown: Check = {
  name,
  run: async (root) =>
    (await listFiles(root))
      .filter((file) => file.endsWith('.md') && !allowed(file))
      .map((file) => ({
        check: name,
        file,
        line: 1,
        message: 'markdown outside README.md and docs/superpowers/',
      })),
};
