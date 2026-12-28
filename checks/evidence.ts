import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import { isRecord, parseJson } from '../src/json/index.ts';
import { floorNote } from './coverage-floor.ts';
import { briefChanges } from './evidence-briefs.ts';
import { callers } from './evidence-callers.ts';
import type { Added } from './evidence-diff.ts';
import { addedLines, dependencyChanges, diffSize } from './evidence-diff.ts';
import { firstUses } from './evidence-firsts.ts';
import type { Part } from './evidence-overview.ts';
import {
  anchored,
  callerSummary,
  counted,
  overview,
  plural,
} from './evidence-overview.ts';
import type { Ran, TestRun } from './evidence-run.ts';
import { run, runTests, shortRef } from './evidence-run.ts';
import { fullSuite, redGreen } from './evidence-testing.ts';
import { testChanges } from './evidence-tests.ts';
import { command, fence, mark } from './evidence-text.ts';
import { checks, runAll } from './index.ts';
import { findSuppressions } from './suppressions.ts';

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

async function checkList(root: string): Promise<Part> {
  const { findings } = await runAll(root);
  const lines = checks.map((c) => {
    const count = findings.filter((f) => f.check === c.name).length;
    return count === 0 ? `- ✅ ${c.name}` : `- ❌ ${c.name} (${count})`;
  });
  const list = lines.join('\n');
  const total = findings.length;
  const failing = new Set(findings.map((f) => f.check)).size;
  const of = `${checks.length - failing} of ${checks.length} pass`;
  return {
    id: 'checks',
    label: 'Checks',
    summary: `${mark(total)} ${of}, ${plural(total, 'finding')}`,
    text: `<details><summary>Checks</summary>\n\n${list}\n\n</details>`,
  };
}

export const suiteStep = 'bun run test';

function afterSuite(root: string, suite: TestRun): Ran {
  if (suite.code !== 0) {
    return suite;
  }
  mkdirSync(join(root, 'coverage'), {
    recursive: true,
  });
  writeFileSync(join(root, 'coverage', 'lcov.info'), suite.lcov);
  return run(root, [
    'bun',
    'run',
    'coverage',
  ]);
}

function failureOf(root: string, step: string[], out: string): string {
  const tail = out.trimEnd().split('\n').slice(-40).join('\n');
  const floor = floorNote(root, out);
  return `**${command(step)}**\n\n${floor}${fence}\n${tail}\n${fence}`;
}

function gate(root: string, steps: string[][], suite: TestRun): Part {
  const rows: string[] = [];
  const failures: string[] = [];
  for (const step of steps) {
    const ran =
      step.join(' ') === suiteStep ? afterSuite(root, suite) : run(root, step);
    rows.push(
      `| ${command(step)} | ${ran.code === 0 ? '✅' : `❌ exit ${ran.code}`} |`,
    );
    if (ran.code !== 0) {
      failures.push(failureOf(root, step, ran.out));
    }
  }
  const table = [
    '| Step | Result |',
    '| --- | --- |',
    ...rows,
  ].join('\n');
  const passed = steps.length - failures.length;
  return {
    id: 'gate',
    label: 'Gate',
    summary: `${mark(failures.length)} ${passed} of ${steps.length} steps pass`,
    text: [
      '### Gate',
      table,
      ...failures,
    ].join('\n\n'),
  };
}

async function changes(
  root: string,
  base: string,
  added: Added,
): Promise<Part[]> {
  const deps = dependencyChanges(root, base);
  const firsts = firstUses(root, base);
  const calls = callers(root, base);
  const suppressed = await suppressionsAdded(root, added);
  const size = diffSize(root, base);
  const briefs = briefChanges(root, base);
  return [
    {
      id: 'size',
      label: 'Size',
      summary: size.replace(/^📏 /, ''),
      text: `### Changes\n\n${size}`,
    },
    {
      id: 'dependencies',
      label: 'Dependencies',
      summary: deps.endsWith('no changes') ? 'no changes' : counted(deps),
      text: deps,
    },
    {
      id: 'first-uses',
      label: 'First uses',
      summary: counted(firsts),
      text: firsts,
    },
    {
      id: 'callers',
      label: 'Callers of changed exports',
      summary: callerSummary(calls),
      text: calls,
    },
    {
      id: 'suppressions',
      label: 'Suppressions added',
      summary: counted(suppressed),
      text: suppressed,
    },
    {
      id: 'briefs',
      label: 'Briefs changed',
      summary: counted(briefs),
      text: briefs,
    },
  ];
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

function commits(root: string, base: string): Part {
  const log = run(root, [
    'git',
    'log',
    '--format=- `%h` %s',
    '--no-merges',
    `${base}..HEAD`,
  ]).out.trim();
  return {
    id: 'commits',
    label: 'Commits',
    summary: plural(log.split('\n').filter(Boolean).length, 'commit'),
    text: `### Commits\n\n${log}`,
  };
}

export async function evidence(
  root: string,
  base: string,
  steps: string[][],
): Promise<string> {
  const added = addedLines(root, base);
  const { green, red, rule, tests } = redGreen(
    root,
    base,
    testChanges(root, base),
  );
  const suite = runTests(root, [], true);
  const parts = [
    commits(root, base),
    ...(await changes(root, base, added)),
    tests,
    red,
    ...rule,
    green,
    fullSuite(root, added, suite),
    gate(root, steps, suite),
    await checkList(root),
  ];
  return [
    '## Evidence',
    `On \`${shortRef(root, 'HEAD')}\`.`,
    overview(parts),
    ...parts.map(anchored),
  ].join('\n\n');
}
