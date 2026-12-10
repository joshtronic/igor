import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

export type Finding = {
  check: string;
  file: string;
  line: number;
  message: string;
};

export type Report = {
  code: number;
  stderr: string[];
  stdout: string[];
};

export type Check = {
  name: string;
  run: (root: string) => Promise<Finding[]>;
};

const skipped = new Set([
  '.git',
  'node_modules',
  '.superpowers',
]);

export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, {
      withFileTypes: true,
    })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join('/');
      if (skipped.has(entry.name) || rel === 'checks/fixtures') {
        continue;
      }
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  }
  await walk(root);
  return out.sort();
}

export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === '\n') {
      line += 1;
    }
  }
  return line;
}
