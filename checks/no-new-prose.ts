import type { Check } from './files.ts';
import { listFiles } from './files.ts';

const name = 'no-new-prose';

const prose = /\.(md|markdown|txt|text|rst|adoc|org)$/;

const allowed = [
  'AGENTS.md',
  'README.md',
  'src/briefs/build.txt',
  'src/briefs/shape.txt',
];

export const noNewProse: Check = {
  name,
  run: async (root) =>
    (await listFiles(root))
      .filter((file) => prose.test(file) && !allowed.includes(file))
      .map((file) => ({
        file,
        check: name,
        line: 1,
        message: 'a prose file not on the allowed list in no-new-prose.ts',
      })),
};
