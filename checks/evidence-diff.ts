import { isRecord, parseJson } from '../src/json/index.ts';
import { isTest, run } from './evidence-run.ts';

export type Added = Map<string, Set<number>>;

const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

export function addedLines(root: string, base: string): Added {
  const diff = run(root, [
    'git',
    'diff',
    '-U0',
    `${base}...HEAD`,
  ]).out;
  const added: Added = new Map();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.replace(/^\+\+\+ (b\/)?/, '');
      continue;
    }
    const match = hunk.exec(line);
    if (match) {
      const start = Number(match[1]);
      const lines = added.get(file) ?? new Set<number>();
      for (let offset = 0; offset < Number(match[2] ?? 1); offset += 1) {
        lines.add(start + offset);
      }
      added.set(file, lines);
    }
  }
  return added;
}

const lockFiles = [
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
];

function isLockFile(path: string): boolean {
  return lockFiles.includes(path.split('/').at(-1) ?? '');
}

function countOf(root: string, base: string, only: string[]): number {
  return Number(
    run(root, [
      'git',
      'rev-list',
      '--count',
      '--first-parent',
      ...only,
      `${base}..HEAD`,
    ]).out.trim(),
  );
}

export function throughMerges(root: string, base: string): string {
  const merges = countOf(root, base, [
    '--merges',
  ]);
  const isAllMerges = merges > 0 && merges === countOf(root, base, []);
  return isAllMerges ? `, all through ${merges} merged PRs` : '';
}

function sizeRows(root: string, base: string): string[][] {
  const stat = run(root, [
    'git',
    'diff',
    '--numstat',
    `${base}...HEAD`,
  ]).out;
  return stat
    .split('\n')
    .filter(Boolean)
    .map((r) => r.split('\t'))
    .filter((r) => !isLockFile(r[2] ?? ''));
}

export function changedLines(root: string, base: string): number {
  return sizeRows(root, base).reduce(
    (sum, r) => sum + (Number(r[0]) || 0) + (Number(r[1]) || 0),
    0,
  );
}

export function diffSize(root: string, base: string): string {
  const rows = sizeRows(root, base);
  const plus = rows.reduce((sum, r) => sum + (Number(r[0]) || 0), 0);
  const minus = rows.reduce((sum, r) => sum + (Number(r[1]) || 0), 0);
  const tests = rows.filter((r) => isTest(r[2] ?? '')).length;
  const noun = tests === 1 ? 'test file' : 'test files';
  const lines = `+${plus} −${minus} (${tests} ${noun})`;
  const merged = throughMerges(root, base);
  return `📏 ${rows.length} files changed, ${lines}${merged}`;
}

function dependencies(root: string, ref: string): Record<string, string> {
  const shown = run(root, [
    'git',
    'show',
    `${ref}:package.json`,
  ]);
  if (shown.code !== 0) {
    return {};
  }
  const json = parseJson(shown.out, `package.json at ${ref}`);
  const out: Record<string, string> = {};
  for (const field of [
    'dependencies',
    'devDependencies',
  ]) {
    const deps = isRecord(json) ? json[field] : undefined;
    for (const [name, version] of Object.entries(isRecord(deps) ? deps : {})) {
      out[name] = String(version);
    }
  }
  return out;
}

function change(name: string, from?: string, to?: string): string {
  if (from === undefined) {
    return `- ➕ \`${name}\` ${to}`;
  }
  if (to === undefined) {
    return `- ➖ \`${name}\` ${from}`;
  }
  return `- 🔁 \`${name}\` ${from} → ${to}`;
}

export function dependencyChanges(root: string, base: string): string {
  const before = dependencies(root, base);
  const after = dependencies(root, 'HEAD');
  const names = [
    ...new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ]),
  ];
  const lines = names
    .sort()
    .filter((n) => before[n] !== after[n])
    .map((n) => change(n, before[n], after[n]));
  return lines.length === 0
    ? '📦 Dependencies: no changes'
    : `📦 Dependencies:\n\n${lines.join('\n')}`;
}
