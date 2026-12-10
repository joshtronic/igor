import { join } from 'node:path';
import type { Clone } from './clones.ts';
import { findClones } from './clones.ts';
import type { Check, Finding } from './files.ts';
import { listFiles } from './files.ts';

const name = 'no-clones';

const size = 50;

function isTest(file: string): boolean {
  return /\.test\.tsx?$/.test(file);
}

function finding({ a, b, tokens }: Clone): Finding {
  return {
    check: name,
    file: b.file,
    line: b.start,
    message: `${tokens} tokens copied from ${a.file}:${a.start}-${a.end}`,
  };
}

export const noClones: Check = {
  name,
  run: async (root) => {
    const files = (await listFiles(root)).filter((f) => /\.tsx?$/.test(f));
    const sources = await Promise.all(
      files.map(async (file) => ({
        file,
        text: await Bun.file(join(root, file)).text(),
      })),
    );
    const code = sources.filter((s) => !isTest(s.file));
    const tests = findClones(sources, size, true).filter(
      (c) => isTest(c.a.file) || isTest(c.b.file),
    );
    return [
      ...findClones(code, size),
      ...tests,
    ].map(finding);
  },
};
