import { coverage } from './evidence-coverage.ts';
import type { Added } from './evidence-diff.ts';
import type { Part } from './evidence-overview.ts';
import type { Breach } from './evidence-rule.ts';
import { breach, commitRule } from './evidence-rule.ts';
import type { Case, TestRun } from './evidence-run.ts';
import {
  atBase,
  changedFiles,
  isTest,
  runTests,
  shortRef,
} from './evidence-run.ts';
import type { Listed, TestChanges } from './evidence-tests.ts';
import { listed, movedList, testCount, testList } from './evidence-tests.ts';
import {
  caseList,
  command,
  errors,
  mark,
  outcome,
  paragraphs,
} from './evidence-text.ts';

function testBlock(parts: string[], ran: TestRun, shown: Listed): string {
  const head = `${command(parts)} → ${outcome(ran)}`;
  return paragraphs([
    head,
    shown.lines.join('\n'),
    errors(ran),
  ]);
}

type Tested = {
  green: Part;
  red: Part;
  rule: Part[];
  tests: Part;
};

function noTests(): Tested {
  const none = 'no test files changed';
  return {
    green: {
      id: 'green',
      label: 'Green',
      summary: none,
      text: '',
    },
    red: {
      id: 'red',
      label: 'Red',
      summary: none,
      text: '',
    },
    rule: [],
    tests: {
      id: 'tests',
      label: 'Tests',
      summary: none,
      text: '### Testing\n\nNo test files changed.',
    },
  };
}

function testsPart(changes: TestChanges): Part {
  return {
    id: 'tests',
    label: 'Tests',
    summary: testCount(changes),
    text: paragraphs([
      '### Testing',
      `🧮 Tests: ${testCount(changes)}`,
      testList(changes),
      movedList(changes),
    ]),
  };
}

function rulePart(broke: Breach): Part {
  return {
    id: 'test-rule',
    label: 'Test rule',
    summary: broke.summary,
    text: `#### 🚫 Test rule\n\n${broke.text}`,
  };
}

function redPart(heading: string, block: string, shown: Listed): Part {
  const failed = shown.failed;
  const warning =
    failed === 0
      ? "\n\n⚠️ These tests pass without the change, so they don't show it."
      : '';
  const of = `${failed} of ${shown.lines.length}`;
  const skipped = `${shown.skipped} skipped`;
  const mark = failed > 0 ? '❌' : '⚠️';
  return {
    id: 'red',
    label: 'Red',
    summary: `${mark} ${of} fail before the change, ${skipped}`,
    text: `${heading}\n\n${block}${warning}`,
  };
}

function greenPart(block: string, shown: Listed): Part {
  const total = shown.lines.length;
  const passed = total - shown.failed - shown.skipped;
  const flag =
    shown.skipped > 0 && shown.failed === 0 ? '⚠️' : mark(shown.failed);
  return {
    id: 'green',
    label: 'Green',
    summary: `${flag} ${passed} of ${total} pass, ${shown.skipped} skipped`,
    text: `#### 🟢 Green: on this branch\n\n${block}`,
  };
}

export function redGreen(
  root: string,
  base: string,
  changes: TestChanges,
): Tested {
  const files = changedFiles(root, base);
  const tests = files.filter(isTest);
  if (tests.length === 0) {
    return noTests();
  }
  const parts = [
    'bun',
    'test',
    ...tests,
  ];
  const red = atBase(root, base, files);
  const redShown = listed(changes, red);
  const green = runTests(root, tests);
  const greenShown = listed(changes, green);
  const at = shortRef(root, base);
  const heading = `#### 🔴 Red: before the change (\`${at}\`)`;
  const broke = breach(commitRule(root, base), changes, red);
  return {
    green: greenPart(testBlock(parts, green, greenShown), greenShown),
    red: redPart(heading, testBlock(parts, red, redShown), redShown),
    rule: broke
      ? [
          rulePart(broke),
        ]
      : [],
    tests: testsPart(changes),
  };
}

function byFile(list: Case[]): string {
  const files = [
    ...new Set(list.map((c) => c.file)),
  ];
  return files
    .map((f) => `**${f}**\n\n${caseList(list.filter((c) => c.file === f))}`)
    .join('\n\n');
}

export function fullSuite(root: string, added: Added, ran: TestRun): Part {
  const failed = ran.cases.filter((c) => !(c.passed || c.skipped)).length;
  const skipped = ran.cases.filter((c) => c.skipped).length;
  const passed = ran.cases.length - failed - skipped;
  const counts = `${passed} passed, ${failed} failed, ${skipped} skipped`;
  const exited = failed === 0 && ran.code !== 0 ? `; exit ${ran.code}` : '';
  const count =
    ran.timedOutAfter === undefined
      ? `${mark(failed + (exited ? 1 : 0))} ${counts}${exited}`
      : `❌ timed out after ${ran.timedOutAfter / 1_000}s: ${counts}`;
  const all = `<details><summary>All tests</summary>\n\n${byFile(ran.cases)}`;
  return {
    id: 'full-suite',
    label: 'Full suite',
    summary: count,
    text: [
      '#### 🧪 Full suite',
      paragraphs([
        [
          count,
          ...coverage(root, ran.lcov, added),
        ].join('\n'),
        errors(ran),
      ]),
      `${all}\n\n</details>`,
    ].join('\n\n'),
  };
}
