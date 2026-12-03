import { IgorError } from '../src/errors/index.ts';
import { isRecord, parseJson } from '../src/json/index.ts';
import {
  atBase,
  type Case,
  changedFiles,
  isTest,
  type Ran,
  run,
  runTests,
  shortRef,
  type TestRun,
} from './evidence-run.ts';

const fence = '```';

const errorLine = /^error: |^Expected|^Received/;

function mark(code: number): string {
  return code === 0 ? '✅' : '❌';
}

function command(parts: string[]): string {
  return `\`${parts.join(' ')}\``;
}

function caseList(list: Case[]): string {
  return list.map((c) => `- ${c.passed ? '✅' : '❌'} ${c.name}`).join('\n');
}

function errors(ran: Ran): string {
  const kept = ran.out.split('\n').filter((l) => errorLine.test(l));
  return kept.length > 0 ? `${fence}\n${kept.join('\n')}\n${fence}` : '';
}

function paragraphs(parts: string[]): string {
  return parts.filter(Boolean).join('\n\n');
}

function testBlock(parts: string[], ran: TestRun): string {
  const head = `${command(parts)} → exit ${ran.code} ${mark(ran.code)}`;
  return paragraphs([head, caseList(ran.cases), errors(ran)]);
}

function redGreen(root: string, base: string): string {
  const files = changedFiles(root, base);
  const tests = files.filter(isTest);
  if (tests.length === 0) {
    return 'No test files changed.';
  }
  const parts = ['bun', 'test', ...tests];
  const red = atBase(root, base, files);
  const warning =
    red.code === 0
      ? "\n\n⚠️ These tests pass without the change, so they don't show it."
      : '';
  return [
    `#### 🔴 Red: before the change (\`${shortRef(root, base)}\`)`,
    `${testBlock(parts, red)}${warning}`,
    '#### 🟢 Green: on this branch',
    testBlock(parts, runTests(root, tests)),
  ].join('\n\n');
}

function byFile(list: Case[]): string {
  const files = [...new Set(list.map((c) => c.file))];
  return files
    .map((f) => `**${f}**\n\n${caseList(list.filter((c) => c.file === f))}`)
    .join('\n\n');
}

function fullSuite(root: string): string {
  const ran = runTests(root, []);
  const failed = ran.cases.filter((c) => !c.passed).length;
  const passed = ran.cases.length - failed;
  const count = `${mark(failed)} ${passed} passed, ${failed} failed`;
  const all = `<details><summary>All tests</summary>\n\n${byFile(ran.cases)}`;
  return [
    '#### 🧪 Full suite',
    paragraphs([count, errors(ran)]),
    `${all}\n\n</details>`,
  ].join('\n\n');
}

function gate(root: string, steps: string[][]): string {
  const rows: string[] = [];
  const failures: string[] = [];
  for (const step of steps) {
    const ran = run(root, step);
    rows.push(
      `| ${command(step)} | ${ran.code === 0 ? '✅' : `❌ exit ${ran.code}`} |`,
    );
    if (ran.code !== 0) {
      const tail = ran.out.trimEnd().split('\n').slice(-40).join('\n');
      failures.push(`**${command(step)}**\n\n${fence}\n${tail}\n${fence}`);
    }
  }
  const table = ['| Step | Result |', '| --- | --- |', ...rows].join('\n');
  return ['### Gate', table, ...failures].join('\n\n');
}

export function gateSteps(packageJson: string): string[][] {
  const parsed = parseJson(packageJson, 'package.json');
  const scripts = isRecord(parsed) ? parsed.scripts : undefined;
  const check = isRecord(scripts) ? scripts.check : undefined;
  if (typeof check !== 'string') {
    throw new IgorError('checks', 'package.json has no check script');
  }
  return check.split(' && ').map((step) => step.split(' '));
}

export function evidence(
  root: string,
  base: string,
  steps: string[][],
): string {
  const log = run(root, [
    'git',
    'log',
    '--format=- `%h` %s',
    '--no-merges',
    `${base}..HEAD`,
  ]);
  return [
    '---',
    '## Evidence',
    `### Commits\n\n${log.out.trim()}`,
    `### Testing\n\n${redGreen(root, base)}`,
    fullSuite(root),
    gate(root, steps),
  ].join('\n\n');
}
