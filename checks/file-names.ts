import type { Check } from './files.ts';
import { listFiles } from './files.ts';

const name = 'file-names';

const min = 3;

function isTooShort(file: string): boolean {
  const base = file.split('/').at(-1) ?? '';
  return !base.startsWith('.') && (base.split('.')[0] ?? '').length < min;
}

export const fileNames: Check = {
  name,
  run: async (root) =>
    (await listFiles(root)).filter(isTooShort).map((file) => ({
      file,
      check: name,
      line: 1,
      message: `name under ${min} characters; say what the file holds`,
    })),
};
