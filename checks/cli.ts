import { join } from 'node:path';
import { evidenceAt, prePush } from './at-commit.ts';
import { stagedGate } from './commit-gate.ts';
import {
  cleanMessage,
  commitProblems,
  commitsSince,
  isMerging,
} from './commit-messages.ts';
import { coverageReport } from './coverage.ts';
import { gateSteps } from './evidence.ts';
import type { Finding, Report } from './files.ts';
import { listFiles } from './files.ts';
import { fixFiles, fixStaged } from './fix.ts';
import { runGate } from './hermetic.ts';
import { report, runAll } from './index.ts';
import { bodyProblems } from './pr-body.ts';

const root = join(import.meta.dir, '..');

const files = {
  baseline: join(import.meta.dir, 'coverage-baseline.json'),
  lcov: join(root, 'coverage', 'lcov.info'),
};

const [command = 'checks', arg = '', ref = 'HEAD'] = process.argv.slice(2);

function fixed(list: string[]): Report {
  return {
    code: 0,
    stderr: [],
    stdout: list.map((f) => `fixed ${f}`),
  };
}

async function message(file: string): Promise<Report> {
  if (isMerging(root)) {
    return {
      code: 0,
      stderr: [],
      stdout: [],
    };
  }
  const text = cleanMessage(await Bun.file(file).text());
  const findings: Finding[] = commitProblems(text).map((p) => ({
    ...p,
    check: 'commit-messages',
    file: 'message',
  }));
  return report({
    findings,
    suppressions: [],
  });
}

async function prBody(file: string, sha: string): Promise<Report> {
  const problems = bodyProblems(await Bun.file(file).text(), sha);
  return {
    code: problems.length > 0 ? 1 : 0,
    stderr: problems,
    stdout: [],
  };
}

async function packageJson(): Promise<string> {
  return Bun.file(join(root, 'package.json')).text();
}

async function run(): Promise<Report> {
  switch (command) {
    case 'coverage':
      return coverageReport(files, process.argv.includes('--update'));
    case 'evidence':
      return {
        code: 0,
        stderr: [],
        stdout: [
          await evidenceAt(root, arg || 'origin/main', ref),
        ],
      };
    case 'gate':
      return {
        code:
          arg === '--staged'
            ? stagedGate(root)
            : runGate(root, gateSteps(await packageJson())),
        stderr: [],
        stdout: [],
      };
    case 'pre-push':
      return {
        code: await prePush(root, await Bun.stdin.text()),
        stderr: [],
        stdout: [],
      };
    case 'pr-body':
      return prBody(arg, ref);
    case 'fix':
      return fixed(fixFiles(root, await listFiles(root)));
    case 'fix-staged':
      return fixed(fixStaged(root));
    case 'commit-msg':
      return message(arg);
    case 'commits':
      return report({
        findings: commitsSince(root, arg),
        suppressions: [],
      });
    default:
      return report(await runAll(root));
  }
}

const { code, stderr, stdout } = await run();

for (const line of stdout) {
  console.log(line);
}

for (const line of stderr) {
  console.error(line);
}

process.exit(code);
