import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Engine, Outcome } from '../engine/index.ts';
import { runGates } from '../gates/index.ts';
import { gitOutput } from '../git/index.ts';
import type { Command, ProjectConfig } from '../project/index.ts';
import { schemaFor } from '../runner/index.ts';
import type { Task } from './mine.ts';

export type BenchDeps = {
  allowHosts: string[];
  brief: string;
  engine: Engine;
  gates: Command[];
  label: string;
  logDir: string;
  repo: string;
  gradeTimeoutMs?: number;
  now?: () => Date;
};

export type Score = {
  at: string;
  label: string;
  number: number;
  passed: boolean;
  result: Outcome;
  seconds: number;
  tokens: number;
};

const outcomes: Outcome[] = [
  'api_unavailable',
  'auth_failed',
  'crash',
  'model_unavailable',
  'refusal',
  'success',
  'timeout',
  'turn_limit',
  'usage_limit',
];

export function isOutcome(value: unknown): value is Outcome {
  return outcomes.some((outcome) => outcome === value);
}

const benchTimeoutMs = 60 * 60 * 1_000;

const benchMaxTurns = 200;

const graders = [
  'install',
  'tests',
];

function didPass(deps: BenchDeps, dir: string, task: Task): boolean {
  const back = gitOutput(dir, [
    'checkout',
    task.head,
    '--',
    ...task.tests,
  ]);
  const cfg: Pick<ProjectConfig, 'checks' | 'gates'> = {
    checks: [],
    gates: deps.gates.filter((gate) => graders.includes(gate.name)),
  };
  const logs = join(deps.logDir, String(task.number));
  return (
    back !== undefined
    && cfg.gates.some((gate) => gate.name === 'tests')
    && runGates(cfg, dir, logs, deps.gradeTimeoutMs ?? benchTimeoutMs).every(
      (gate) => gate.ok,
    )
  );
}

function openWorktree(deps: BenchDeps, base: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'igor-bench-')), 'work');
  gitOutput(deps.repo, [
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    base,
  ]);
  mkdirSync(deps.logDir, {
    recursive: true,
  });
  return dir;
}

function closeWorktree(repo: string, dir: string): void {
  gitOutput(repo, [
    'worktree',
    'remove',
    '--force',
    dir,
  ]);
  rmSync(dirname(dir), {
    force: true,
    recursive: true,
  });
}

export async function runTask(deps: BenchDeps, task: Task): Promise<Score> {
  const now = deps.now ?? ((): Date => new Date());
  const dir = openWorktree(deps, task.base);
  using cleanup = new DisposableStack();
  cleanup.defer(() => closeWorktree(deps.repo, dir));
  const started = now();
  const ran = await deps.engine.run({
    allowHosts: deps.allowHosts,
    brief: deps.brief,
    context: task.spec,
    cwd: dir,
    logPath: join(deps.logDir, `${task.number}.jsonl`),
    maxTurns: benchMaxTurns,
    schema: schemaFor('build') ?? {},
    step: 'build',
    timeoutMs: benchTimeoutMs,
  });
  const passed = ran.result === 'success' && didPass(deps, dir, task);
  return {
    passed,
    at: started.toISOString(),
    label: deps.label,
    number: task.number,
    result: ran.result,
    seconds: (now().getTime() - started.getTime()) / 1_000,
    tokens: (ran.usage?.inputTokens ?? 0) + (ran.usage?.outputTokens ?? 0),
  };
}

function average(scores: Score[], pick: (score: Score) => number): number {
  return (
    scores.reduce((total, score) => total + pick(score), 0) / scores.length
  );
}

function rounded(value: number): string {
  return value.toLocaleString('en-US', {
    maximumFractionDigits: 1,
  });
}

export function benchTable(scores: Score[]): string[] {
  const labels = [
    ...new Set(scores.map((score) => score.label)),
  ];
  const rows = labels.map((label) => {
    const mine = scores.filter((score) => score.label === label);
    const passed = mine.filter((score) => score.passed).length;
    return [
      label,
      `${passed} of ${mine.length}`,
      rounded(Math.round(average(mine, (score) => score.tokens))),
      rounded(average(mine, (score) => score.seconds) / 60),
    ];
  });
  return [
    '| Engine | Passed | Tokens per task | Minutes per task |',
    '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}
