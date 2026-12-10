import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sharedHermeticEnv } from './hermetic.ts';

export type Ran = {
  code: number;
  out: string;
  timedOutAfter?: number;
};

export type Case = {
  file: string;
  name: string;
  passed: boolean;
  skipped: boolean;
};

export type TestRun = Ran & {
  cases: Case[];
  lcov: string;
};

export const testRunLimit = 600_000;

export const testTimeout = '--timeout=30000';

const testCase = new RegExp(
  '<testcase name="([^"]*)"[^>]*?file="([^"]*)"[^>]*?'
    + '(?:/>|>([\\s\\S]*?)</testcase>)',
  'g',
);

const entities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

export function run(cwd: string, command: string[], limit?: number): Ran {
  const env = sharedHermeticEnv();
  const ran = Bun.spawnSync(command, {
    cwd,
    env,
    stderr: 'pipe',
    stdout: 'pipe',
    timeout: limit,
  });
  const out = `${ran.stdout.toString()}${ran.stderr.toString()}`;
  return {
    out,
    code: ran.exitCode ?? 1,
    ...(ran.exitedDueToTimeout
      ? {
          timedOutAfter: limit,
        }
      : {}),
  };
}

function decodeEntities(text: string): string {
  return text.replace(/&(\w+);/g, (all, name: string) => entities[name] ?? all);
}

function cases(xml: string): Case[] {
  return [
    ...xml.matchAll(testCase),
  ].map((m) => ({
    file: decodeEntities(m[2] ?? ''),
    name: decodeEntities(m[1] ?? ''),
    passed: !/<failure|<skipped/.test(m[3] ?? ''),
    skipped: (m[3] ?? '').includes('<skipped'),
  }));
}

export function printedFailures(out: string): Case[] {
  const found: Case[] = [];
  let file = '';
  for (const line of out.split('\n')) {
    file = /^(?:::group::)?(\S+\.test\.ts):$/.exec(line)?.[1] ?? file;
    const name = /^\(fail\) (.*) \[[\d.]+m?s\]$/.exec(line)?.[1];
    if (name !== undefined) {
      found.push({
        file,
        name,
        passed: false,
        skipped: false,
      });
    }
  }
  return found;
}

function readIfThere(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function coverageFlags(dir: string, isWanted: boolean): string[] {
  return isWanted
    ? [
        '--coverage',
        '--coverage-reporter=lcov',
        `--coverage-dir=${dir}`,
      ]
    : [];
}

export function runTests(
  cwd: string,
  tests: string[],
  isCovered = false,
  limit = testRunLimit,
): TestRun {
  const dir = mkdtempSync(join(tmpdir(), 'igor-junit-'));
  const report = join(dir, 'r.xml');
  const command = [
    'bun',
    'test',
    testTimeout,
    '--reporter=junit',
    `--reporter-outfile=${report}`,
    ...coverageFlags(dir, isCovered),
    ...tests,
  ];
  const ran = run(cwd, command, limit);
  const result = {
    ...ran,
    cases:
      ran.timedOutAfter === undefined
        ? cases(readIfThere(report))
        : printedFailures(ran.out),
    lcov: readIfThere(join(dir, 'lcov.info')),
  };
  rmSync(dir, {
    force: true,
    recursive: true,
  });
  return result;
}

export function isTest(file: string): boolean {
  return file.endsWith('.test.ts');
}

export function changedFiles(root: string, base: string): string[] {
  const range = [
    'diff',
    '--name-only',
    '--no-renames',
    '--diff-filter=AM',
    `${base}...HEAD`,
  ];
  return run(root, [
    'git',
    ...range,
  ])
    .out.split('\n')
    .filter((f) => isTest(f) || /(^|\/)(fixtures|testing)\//.test(f));
}

function copyInto(root: string, dir: string, file: string): void {
  const script = 'mkdir -p "$(dirname "$2")" && cp "$1" "$2"';
  run(root, [
    'sh',
    '-c',
    script,
    'cp',
    file,
    join(dir, file),
  ]);
}

export function addWorktree(root: string, ref: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'igor-commit-')));
  run(root, [
    'git',
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    ref,
  ]);
  if (existsSync(join(root, 'node_modules'))) {
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  }
  return dir;
}

export function removeWorktree(root: string, dir: string): void {
  run(root, [
    'git',
    'worktree',
    'remove',
    '--force',
    dir,
  ]);
  rmSync(dir, {
    force: true,
    recursive: true,
  });
}

export function atBase(root: string, base: string, files: string[]): TestRun {
  const dir = addWorktree(root, base);
  for (const file of files) {
    copyInto(root, dir, file);
  }
  const tested = runTests(dir, files.filter(isTest));
  removeWorktree(root, dir);
  return {
    ...tested,
    out: tested.out.replaceAll(`${dir}/`, ''),
  };
}

export function shortRef(root: string, ref: string): string {
  return run(root, [
    'git',
    'rev-parse',
    '--short=7',
    ref,
  ]).out.trim();
}

export function testFiles(
  root: string,
  base: string,
): [
  string,
  string,
][] {
  return run(root, [
    'git',
    'diff',
    '--name-status',
    '-M',
    `${base}...HEAD`,
  ])
    .out.split('\n')
    .filter(Boolean)
    .map(
      (
        line,
      ): [
        string,
        string,
      ] => {
        const parts = line.split('\t');
        const now = parts.at(-1) ?? '';
        return [
          parts[0]?.startsWith('R') ? (parts[1] ?? now) : now,
          now,
        ];
      },
    )
    .filter(([was, now]) => isTest(was) || isTest(now));
}
