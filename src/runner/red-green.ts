import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runGates, withFiles } from '../gates/index.ts';
import {
  branchOf,
  gitOutput,
  removeWorktree,
  testsIn,
  worktreeOf,
} from '../git/index.ts';
import type { Command } from '../project/index.ts';
import type { Leg, RedGreen } from '../proof/index.ts';
import type { Ctx } from './types.ts';

function legOf(ran: Leg | undefined): Leg {
  return {
    exitCode: ran?.exitCode ?? null,
    log: ran?.log ?? '',
    name: ran?.name ?? 'tests',
    ok: ran?.ok === true,
  };
}

function gateNamed(ctx: Ctx, name: string): Command[] {
  return ctx.cfg.gates.filter((gate) => gate.name === name);
}

function baseLeg(
  ctx: Ctx,
  tests: Command,
  added: string[],
  logDir: string,
): Leg {
  const { deps, item, project } = ctx;
  const head = worktreeOf(deps.stateDir, item.id);
  const dir = `${head}-base`;
  if (existsSync(dir)) {
    removeWorktree(project.path, dir);
  }
  gitOutput(project.path, [
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    `origin/${ctx.base}`,
  ]);
  for (const file of added) {
    mkdirSync(dirname(join(dir, file)), {
      recursive: true,
    });
    cpSync(join(head, file), join(dir, file));
  }
  const ran = runGates(
    {
      checks: [],
      gates: [
        ...gateNamed(ctx, 'install'),
        withFiles(tests, added),
      ],
    },
    dir,
    join(logDir, 'base'),
  );
  removeWorktree(project.path, dir);
  return legOf(ran.find((leg) => !leg.ok) ?? ran.at(-1));
}

export function redGreen(ctx: Ctx, logDir: string): RedGreen | string {
  const { deps, item, project } = ctx;
  const [tests] = gateNamed(ctx, 'tests');
  if (tests === undefined) {
    return 'no tests in this repo';
  }
  const files = testsIn(project.path, `origin/${ctx.base}`, branchOf(item));
  if (files.touched.length === 0) {
    return 'no new tests';
  }
  const [head] = runGates(
    {
      checks: [],
      gates: [
        withFiles(tests, files.touched),
      ],
    },
    worktreeOf(deps.stateDir, item.id),
    join(logDir, 'head'),
  );
  return {
    added: files.added,
    base:
      files.added.length === 0
        ? null
        : baseLeg(ctx, tests, files.added, logDir),
    head: legOf(head),
    tests: files.touched,
  };
}

export function passedOnBase(proven: RedGreen | string): string | undefined {
  return typeof proven !== 'string' && proven.head.ok && proven.base?.ok
    ? `new tests pass on the base code: ${proven.added.join(', ')}`
    : undefined;
}
