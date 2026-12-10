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
    tests: {
      id: 'tests',
      label: 'Tests',
      summary: none,
      text: '### Testing\n\nNo test files changed.',
    },
  };
}

function testsPart(t: TestChanges): Part {
  return {
    id: 'tests',
    label: 'Tests',
    summary: testCount(t),
    text: paragraphs([
      '### Testing',
      `🧮 Tests: ${testCount(t)}`,
      testList(t),
      movedList(t),
    ]),
  };
}

function redPart(
  heading: string,
  block: string,
  shown: Listed,
  broke?: Breach,
): Part {
  const n = shown.failed;
  const warning =
    n === 0
      ? "\n\n⚠️ These tests pass without the change, so they don't show it."
      : '';
  const of = `${n} of ${shown.lines.length}`;
  const skipped = `${shown.skipped} skipped`;
  return {
    id: 'red',
    label: 'Red',
    summary:
      broke?.summary
      ?? `${n > 0 ? '❌' : '⚠️'} ${of} fail before the change, ${skipped}`,
    text: `${heading}\n\n${block}${broke ? `\n\n${broke.text}` : warning}`,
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

export function redGreen(root: string, base: string, t: TestChanges): Tested {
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
  const redShown = listed(t, red);
  const green = runTests(root, tests);
  const greenShown = listed(t, green);
  const at = shortRef(root, base);
  const heading = `#### 🔴 Red: before the change (\`${at}\`)`;
  const broke = breach(commitRule(root, base), t, red);
  return {
    green: greenPart(testBlock(parts, green, greenShown), greenShown),
    red: redPart(heading, testBlock(parts, red, redShown), redShown, broke),
    tests: testsPart(t),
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
  const count =
    ran.timedOutAfter === undefined
      ? `${mark(failed)} ${counts}`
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
