import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const biome = join(import.meta.dir, '..', 'node_modules', '.bin', 'biome');

function run(root: string, command: string[]): string {
  return Bun.spawnSync(command, {
    cwd: root,
  }).stdout.toString();
}

function names(root: string, args: string[]): string[] {
  return run(root, [
    'git',
    ...args,
  ])
    .split('\n')
    .filter(Boolean);
}

function read(root: string, file: string): string {
  return readFileSync(join(root, file), 'utf8');
}

export function fixFiles(root: string, files: string[]): string[] {
  if (files.length === 0) {
    return [];
  }
  const before = files.map((f) => read(root, f));
  run(root, [
    biome,
    'check',
    '--write',
    '--no-errors-on-unmatched',
    '--files-ignore-unknown=true',
    ...files,
  ]);
  return files.filter((f, i) => read(root, f) !== before[i]);
}

export function fixStaged(root: string): string[] {
  const staged = names(root, [
    'diff',
    '--cached',
    '--name-only',
    '--diff-filter=ACMR',
  ]);
  const unstaged = new Set(
    names(root, [
      'diff',
      '--name-only',
    ]),
  );
  const fixed = fixFiles(
    root,
    staged.filter((f) => !unstaged.has(f)),
  );
  if (fixed.length > 0) {
    run(root, [
      'git',
      'add',
      '--',
      ...fixed,
    ]);
  }
  return fixed;
}
