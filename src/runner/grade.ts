import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Engine, RunRequest, RunResult } from '../engine/index.ts';
import {
  branchOf,
  gitOutput,
  removeWorktree,
  worktreeOf,
} from '../git/index.ts';
import { settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { localRules } from '../project/index.ts';
import { isStillApproved } from './pr-step.ts';
import { failed, moved, record, recorded, runCount, runsOf } from './record.ts';
import { contextFor } from './run-step.ts';
import { formatProblem, schemaFor } from './schemas.ts';
import type { Ctx, Worked } from './types.ts';

const lenses: Record<string, string> = {
  correctness:
    'correctness. Does the change do what the spec asks, for every input '
    + 'it can get? Look for wrong results, unhandled errors, races and '
    + 'missed edge cases.',
  fit:
    'fit with the repo. Does the change belong here as written? Look for '
    + "code that ignores the repo's patterns, repeats what exists, puts "
    + 'logic in the wrong place or will be hard to change.',
  security:
    'security. Can the change be abused, or leak what it should not? Look '
    + 'for injection, unsafe paths, secrets, unchecked outside input and '
    + 'new permissions.',
};

const grades = 'ABCDF';

const reviewTimeoutMs = 30 * 60 * 1_000;

const reviewMaxTurns = 80;

export type Note = {
  file: string;
  line: number;
  note: string;
};

export type Graded = {
  grade: string;
  lens: string;
  notes: Note[];
};

function copyOf(ctx: Ctx): string {
  const { deps, item, project } = ctx;
  const dir = `${worktreeOf(deps.stateDir, item.id)}-review`;
  if (existsSync(dir)) {
    removeWorktree(project.path, dir);
  }
  gitOutput(project.path, [
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    branchOf(item),
  ]);
  return dir;
}

function proofLine(proof: unknown): string {
  const found = isRecord(proof) ? proof.redGreen : undefined;
  if (found === 'no new tests') {
    return 'Proof found no new tests: a code change without them is a finding.';
  }
  return typeof found === 'string'
    ? `Proof: ${found}.`
    : 'Proof: the new tests fail on the base code and pass on the head.';
}

function requestOf(ctx: Ctx, lens: string, cwd: string): RunRequest {
  const { cfg, deps, item } = ctx;
  const logDir = join(deps.stateDir, 'logs', String(item.id));
  mkdirSync(logDir, {
    recursive: true,
  });
  const seq = runCount(deps.store, item.id) + 1;
  return {
    cwd,
    allowHosts: cfg.allowHosts,
    brief: `${deps.briefs.review ?? ''}${localRules(cfg.rulesFile)}`,
    context: [
      contextFor(deps.store, item),
      '',
      `Your lens: ${lenses[lens]}`,
      `The change: origin/${ctx.base}...HEAD`,
      proofLine(item.artifacts.proof),
    ].join('\n'),
    logPath: join(logDir, `${seq}-grade-${lens}.jsonl`),
    maxTurns: reviewMaxTurns,
    schema: schemaFor('grade') ?? {},
    step: `grade-${lens}`,
    timeoutMs: reviewTimeoutMs,
    ...(reviewModel(deps.engine) === undefined
      ? {}
      : {
          model: reviewModel(deps.engine),
        }),
  };
}

export function reviewModel(engine: Engine): string | undefined {
  return engine.name === 'claude' ? 'opus' : undefined;
}

function gradedOf(lens: string, ran: RunResult): Graded {
  const artifact = isRecord(ran.artifact) ? ran.artifact : {};
  return {
    lens,
    grade: String(artifact.grade),
    notes: (Array.isArray(artifact.notes) ? artifact.notes : [])
      .filter(isRecord)
      .map((n) => ({
        file: String(n.file),
        line: Number(n.line),
        note: String(n.note),
      })),
  };
}

function lowest(graded: Graded[]): string {
  return grades[Math.max(...graded.map((g) => grades.indexOf(g.grade)))] ?? 'F';
}

function sentBack(ctx: Ctx, grade: string, graded: Graded[]): Worked {
  const notes = graded.flatMap((g) => g.notes).length;
  const rounds =
    runsOf(ctx.deps.store, ctx.item.id, ctx.item.step).filter(
      (r) => r.outcome === 'fail',
    ).length + 1;
  const reason = `graded ${grade} with ${notes} notes`;
  if (rounds > 1) {
    return recorded(ctx, {
      ok: false,
      outcome: 'no_a',
      reason: `no A after ${rounds} rounds; ${reason}`,
    });
  }
  record(ctx, {
    reason,
    ok: true,
    outcome: 'fail',
  });
  return moved(ctx, 'fail', reason);
}

export async function gradeStep(ctx: Ctx): Promise<Worked> {
  if (isStillApproved(ctx)) {
    record(ctx, {
      ok: true,
      outcome: 'success',
      reason: 'already approved',
    });
    return moved(ctx, 'success');
  }
  const cwd = copyOf(ctx);
  const names = Object.keys(lenses);
  const ran = await Promise.all(
    names.map((lens) => ctx.deps.engine.run(requestOf(ctx, lens, cwd))),
  );
  removeWorktree(ctx.project.path, cwd);
  const broken = ran.find((r) => r.result !== 'success');
  if (broken) {
    return failed(ctx, broken);
  }
  const problem = ran
    .map((r) => formatProblem('grade', r.artifact))
    .find(Boolean);
  if (problem) {
    return recorded(ctx, {
      ok: false,
      outcome: 'bad_artifact',
      reason: `artifact failed its format check: ${problem}`,
    });
  }
  const graded = ran.map((r, i) => gradedOf(names[i] ?? '', r));
  const grade = lowest(graded);
  settle(ctx.deps.store, ctx.workflow, ctx.item.id, {
    grade,
    lenses: graded,
  });
  if (grade !== 'A') {
    return sentBack(ctx, grade, graded);
  }
  record(ctx, {
    ok: true,
    outcome: 'success',
  });
  return moved(ctx, 'success');
}
