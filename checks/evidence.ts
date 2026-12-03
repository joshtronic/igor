import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

type Ran = { code: number; out: string };

const fence = '```';

const testLine = /^\((pass|fail)\) |^\s*\d+ (pass|fail)$|^error: /;

const testCase =
  /<testcase name="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g;

const entities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

const gateLine = /^\s*\d+ (pass|fail)$|line coverage|^\S+:\d+ \S+: |^error: /;

export function withoutGit(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
}

function run(cwd: string, command: string[]): Ran {
  const env = withoutGit();
  const ran = Bun.spawnSync(command, {
    cwd,
    env,
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const out = `${ran.stdout.toString()}${ran.stderr.toString()}`;
  return { out, code: ran.exitCode };
}

function lines(text: string, keep: RegExp): string {
  return text
    .split('\n')
    .filter((l) => keep.test(l))
    .map((l) => l.replace(/ \[[\d.]+ms\]$/, ''))
    .join('\n');
}

function tail(text: string): string {
  return text.trimEnd().split('\n').slice(-40).join('\n');
}

function block(command: string[], ran: Ran, shown: string): string {
  const label = `\`${command.join(' ')}\` → exit ${ran.code}`;
  return `${label}\n\n${fence}\n${shown}\n${fence}`;
}

function testBlock(command: string[], ran: Ran): string {
  return block(command, ran, lines(ran.out, testLine));
}

function gateBlock(gate: string[], ran: Ran): string {
  return block(
    gate,
    ran,
    ran.code === 0 ? lines(ran.out, gateLine) : tail(ran.out),
  );
}

function changed(root: string, base: string): string[] {
  const range = ['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`];
  return run(root, ['git', ...range])
    .out.split('\n')
    .filter((f) => /\.test\.ts$|(^|\/)fixtures\//.test(f));
}

function atBase(root: string, base: string, files: string[]): Ran {
  const dir = mkdtempSync(join(tmpdir(), 'igor-evidence-'));
  run(root, ['git', 'worktree', 'add', '-q', '--detach', dir, base]);
  if (existsSync(join(root, 'node_modules'))) {
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  }
  for (const file of files) {
    run(root, [
      'sh',
      '-c',
      'mkdir -p "$(dirname "$2")" && cp "$1" "$2"',
      'cp',
      file,
      join(dir, file),
    ]);
  }
  const tested = runTests(dir, files.filter(isTest));
  const ran = {
    ...tested,
    out: tested.out.replaceAll(`${realpathSync(dir)}/`, ''),
  };
  run(root, ['git', 'worktree', 'remove', '--force', dir]);
  rmSync(dir, { force: true, recursive: true });
  return ran;
}

function decodeEntities(text: string): string {
  return text.replace(/&(\w+);/g, (all, name: string) => entities[name] ?? all);
}

function cases(xml: string): string {
  return [...xml.matchAll(testCase)]
    .map((m) => {
      const failed = (m[2] ?? '').includes('<failure');
      return `(${failed ? 'fail' : 'pass'}) ${decodeEntities(m[1] ?? '')}`;
    })
    .join('\n');
}

function runTests(cwd: string, tests: string[]): Ran {
  const report = join(mkdtempSync(join(tmpdir(), 'igor-junit-')), 'r.xml');
  const ran = run(cwd, [
    'bun',
    'test',
    '--reporter=junit',
    `--reporter-outfile=${report}`,
    ...tests,
  ]);
  const xml = existsSync(report) ? readFileSync(report, 'utf8') : '';
  rmSync(dirname(report), { force: true, recursive: true });
  return { code: ran.code, out: `${cases(xml)}\n${ran.out}` };
}

function short(root: string, ref: string): string {
  return run(root, ['git', 'rev-parse', '--short=7', ref]).out.trim();
}

function isTest(file: string): boolean {
  return file.endsWith('.test.ts');
}

function testSections(root: string, base: string): string {
  const files = changed(root, base);
  const tests = files.filter(isTest);
  if (tests.length === 0) {
    return '### Red and green\n\nNo test files changed.';
  }
  const command = ['bun', 'test', ...tests];
  const red = testBlock(command, atBase(root, base, files));
  const green = testBlock(command, runTests(root, tests));
  return [
    `### Red: changed tests on ${short(root, base)}\n\n${red}`,
    `### Green: the same tests on this branch\n\n${green}`,
  ].join('\n\n');
}

export function evidence(root: string, base: string, gate: string[]): string {
  const log = run(root, [
    'git',
    'log',
    '--oneline',
    '--no-merges',
    `${base}..HEAD`,
  ]);
  return [
    `### Commits\n\n${fence}\n${log.out.trim()}\n${fence}`,
    testSections(root, base),
    `### Gate\n\n${gateBlock(gate, run(root, gate))}`,
  ].join('\n\n');
}
