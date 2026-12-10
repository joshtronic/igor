import { join } from 'node:path';
import { git, scratchRepo } from '../../src/testing/index.ts';

export const gate = [
  [
    'sh',
    '-c',
    'echo fine',
  ],
];

export async function stage(
  dir: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await Bun.write(join(dir, file), text);
  }
  git(dir, 'add', '.');
}

export function addSource(sign: string): string {
  return (
    'export function add(left: number, right: number): number {\n'
    + `  return left ${sign} right;\n}\n`
  );
}

export async function fixedAdd(): Promise<{
  base: string;
  dir: string;
}> {
  const dir = scratchRepo();
  await stage(dir, {
    'math.ts': addSource('-'),
  });
  git(dir, 'commit', '-q', '-m', 'feat: add');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, {
    'math.test.ts':
      "import { expect, test } from 'bun:test';\n"
      + "import { add } from './math.ts';\n"
      + "test('add <sums>', () => expect(add(1, 2)).toBe(3));\n",
    'math.ts': addSource('+'),
  });
  git(dir, 'commit', '-q', '-m', 'fix: add sums');
  return {
    base,
    dir,
  };
}

export function section(out: string, heading: string): string {
  return out.split(/^#+ /m).find((s) => s.startsWith(heading)) ?? '';
}

export async function libRepo(): Promise<{
  base: string;
  dir: string;
}> {
  const dir = scratchRepo();
  await stage(dir, {
    'lib.ts': 'export const a = 1;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: lib');
  return {
    dir,
    base: git(dir, 'rev-parse', 'HEAD'),
  };
}

export async function change(
  before: Record<string, string>,
  after: Record<string, string>,
): Promise<{
  base: string;
  dir: string;
}> {
  const dir = scratchRepo();
  await stage(dir, before);
  git(dir, 'commit', '-q', '-m', 'feat: before');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, after);
  git(dir, 'commit', '-q', '-m', 'feat: after');
  return {
    base,
    dir,
  };
}
