import { join } from 'node:path';
import { listFiles } from './files.ts';

export type Suppression = {
  check: string;
  file: string;
  line: number;
  reason: string;
};

const allowComment = /^\s*\/\/ allow ([a-z-]+): (\S.*)$/;

export function isAllowComment(text: string): boolean {
  return allowComment.test(text);
}

export async function findSuppressions(root: string): Promise<Suppression[]> {
  const found: Suppression[] = [];

  for (const file of await listFiles(root)) {
    if (!/\.tsx?$/.test(file)) {
      continue;
    }

    const lines = (await Bun.file(join(root, file)).text()).split('\n');

    lines.forEach((text, i) => {
      const match = allowComment.exec(text);

      if (match?.[1] && match[2]) {
        found.push({
          check: match[1],
          file,
          line: i + 2,
          reason: match[2].trim(),
        });
      }
    });
  }

  return found;
}
