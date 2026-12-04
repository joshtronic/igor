import { IgorError } from '../src/errors/index.ts';
import { isRecord, parseJson } from '../src/json/index.ts';
import { callers } from './evidence-callers.ts';
import { coverage } from './evidence-coverage.ts';
import type { Added } from './evidence-diff.ts';
import { addedLines, dependencyChanges, diffSize } from './evidence-diff.ts';
import { firstUses } from './evidence-firsts.ts';
import type { Case, Ran, TestRun } from './evidence-run.ts';
import {
  atBase,
  changedFiles,
  isTest,
  run,
  runTests,
  shortRef,
} from './evidence-run.ts';
import type { TestChanges } from './evidence-tests.ts';
import { shown, testChanges, testCount } from './evidence-tests.ts';
import { checks, runAll } from './index.ts';
import { findSuppressions } from './suppressions.ts';

const fence = '```';

const errorLine = /^error: |^\w*Error: |^Expected|^Received/;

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

function testBlock(
  parts: string[],
  ran: TestRun,
  changes: TestChanges,
): string {
  const head = `${command(parts)} → exit ${ran.code} ${mark(ran.code)}`;
  const { hidden, listed } = shown(changes, ran.cases);
  const noun = hidden === 1 ? 'test' : 'tests';
  return paragraphs([
    head,
    caseList(listed),
    hidden > 0 ? `${hidden} existing ${noun} passed, not listed.` : '',
    errors(ran),
  ]);
}

function redGreen(root: string, base: string): string {
  const files = changedFiles(root, base);
  const tests = files.filter(isTest);
  if (tests.length === 0) {
    return 'No test files changed.';
  }
  const parts = [
    'bun',
    'test',
    ...tests,
  ];
  const changes = testChanges(root, base);
  const red = atBase(root, base, files);
  const warning =
    red.code === 0
      ? "\n\n⚠️ These tests pass without the change, so they don't show it."
      : '';
  return [
    testCount(changes),
    `#### 🔴 Red: before the change (\`${shortRef(root, base)}\`)`,
    `${testBlock(parts, red, changes)}${warning}`,
    '#### 🟢 Green: on this branch',
    testBlock(parts, runTests(root, tests), changes),
  ].join('\n\n');
}

function byFile(list: Case[]): string {
  const files = [
    ...new Set(list.map((c) => c.file)),
  ];
  return files
    .map((f) => `**${f}**\n\n${caseList(list.filter((c) => c.file === f))}`)
    .join('\n\n');
}

function fullSuite(root: string, added: Added): string {
  const ran = runTests(root, [], true);
  const failed = ran.cases.filter((c) => !c.passed).length;
  const passed = ran.cases.length - failed;
  const count = `${mark(failed)} ${passed} passed, ${failed} failed`;
  const all = `<details><summary>All tests</summary>\n\n${byFile(ran.cases)}`;
  return [
    '#### 🧪 Full suite',
    paragraphs([
      [
        count,
        ...coverage(root, ran.lcov, added),
      ].join('\n'),
      errors(ran),
    ]),
    `${all}\n\n</details>`,
  ].join('\n\n');
}

async function suppressionsAdded(root: string, added: Added): Promise<string> {
  const found = (await findSuppressions(root)).filter((s) =>
    added.get(s.file)?.has(s.line - 1),
  );
  if (found.length === 0) {
    return '🙈 Suppressions added: none';
  }
  const lines = found.map(
    (s) => `- \`${s.file}:${s.line}\` ${s.check}: ${s.reason}`,
  );
  return `🙈 Suppressions added:\n\n${lines.join('\n')}`;
}

async function checkList(root: string): Promise<string> {
  const { findings } = await runAll(root);
  const lines = checks.map((c) => {
    const count = findings.filter((f) => f.check === c.name).length;
    return count === 0 ? `- ✅ ${c.name}` : `- ❌ ${c.name} (${count})`;
  });
  const list = lines.join('\n');
  return `<details><summary>Checks</summary>\n\n${list}\n\n</details>`;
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
  const table = [
    '| Step | Result |',
    '| --- | --- |',
    ...rows,
  ].join('\n');
  return [
    '### Gate',
    table,
    ...failures,
  ].join('\n\n');
}

async function changes(
  root: string,
  base: string,
  added: Added,
): Promise<string> {
  return [
    '### Changes',
    [
      diffSize(root, base),
      dependencyChanges(root, base),
    ].join('\n\n'),
    firstUses(root, base),
    callers(root, base),
    await suppressionsAdded(root, added),
  ].join('\n\n');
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

export async function evidence(
  root: string,
  base: string,
  steps: string[][],
): Promise<string> {
  const format = [
    '--format=- `%h` %s',
    '--no-merges',
    `${base}..HEAD`,
  ];
  const log = run(root, [
    'git',
    'log',
    ...format,
  ]);
  const added = addedLines(root, base);
  return [
    '## Evidence',
    `On \`${shortRef(root, 'HEAD')}\`.`,
    `### Commits\n\n${log.out.trim()}`,
    await changes(root, base, added),
    `### Testing\n\n${redGreen(root, base)}`,
    fullSuite(root, added),
    gate(root, steps),
    await checkList(root),
  ].join('\n\n');
}
