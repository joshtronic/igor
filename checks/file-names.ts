import { type Check, listFiles } from './files.ts';

const name = 'file-names';

const min = 3;

function tooShort(file: string): boolean {
  const base = file.split('/').at(-1) ?? '';
  return !base.startsWith('.') && (base.split('.')[0] ?? '').length < min;
}

export const fileNames: Check = {
  name,
  run: async (root) =>
    (await listFiles(root)).filter(tooShort).map((file) => ({
      check: name,
      file,
      line: 1,
      message: `name under ${min} characters; say what the file holds`,
    })),
};
