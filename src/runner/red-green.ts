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
import type { Command, ProjectConfig } from '../project/index.ts';
import { readConfig } from '../project/index.ts';
import type { Leg, RedGreen } from '../proof/index.ts';
import { changedSiblings } from './group.ts';
import type { Ctx } from './types.ts';

export type Proven = RedGreen | string;

type Proving = {
  base: string;
  branch: string;
  cfg: ProjectConfig;
  path: string;
  repo: string;
};

function legOf(ran: Leg | undefined): Leg {
  return {
    exitCode: ran?.exitCode ?? null,
    log: ran?.log ?? '',
    name: ran?.name ?? 'tests',
    ok: ran?.ok === true,
  };
}

function gateNamed(cfg: ProjectConfig, name: string): Command[] {
  return cfg.gates.filter((gate) => gate.name === name);
}

function baseLeg(
  at: Proving,
  tests: Command,
  added: string[],
  logDir: string,
): Leg {
  const dir = `${at.path}-base`;
  if (existsSync(dir)) {
    removeWorktree(at.repo, dir);
  }
  gitOutput(at.repo, [
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    `origin/${at.base}`,
  ]);
  for (const file of added) {
    mkdirSync(dirname(join(dir, file)), {
      recursive: true,
    });
    cpSync(join(at.path, file), join(dir, file));
  }
  const ran = runGates(
    {
      checks: [],
      gates: [
        ...gateNamed(at.cfg, 'install'),
        withFiles(tests, added),
      ],
    },
    dir,
    join(logDir, 'base'),
  );
  removeWorktree(at.repo, dir);
  return legOf(ran.find((leg) => !leg.ok) ?? ran.at(-1));
}

function provedAt(at: Proving, logDir: string): Proven {
  const [tests] = gateNamed(at.cfg, 'tests');
  if (tests === undefined) {
    return 'no tests in this repo';
  }
  const files = testsIn(at.repo, `origin/${at.base}`, at.branch);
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
    at.path,
    join(logDir, 'head'),
  );
  return {
    added: files.added,
    base:
      files.added.length === 0 ? null : baseLeg(at, tests, files.added, logDir),
    head: legOf(head),
    tests: files.touched,
  };
}

export function redGreen(ctx: Ctx, logDir: string): Proven {
  const { deps, item, project } = ctx;
  return provedAt(
    {
      base: ctx.base,
      branch: branchOf(item),
      cfg: ctx.cfg,
      path: worktreeOf(deps.stateDir, item.id),
      repo: project.path,
    },
    logDir,
  );
}

export function partsRedGreen(
  ctx: Ctx,
  logDir: string,
): Record<string, Proven> {
  return Object.fromEntries(
    changedSiblings(ctx).map((sibling) => [
      sibling.name,
      provedAt(
        {
          base: sibling.main,
          branch: branchOf(ctx.item),
          cfg: readConfig(sibling.repo, ctx.deps.configDir),
          path: sibling.path,
          repo: sibling.repo,
        },
        join(logDir, sibling.name),
      ),
    ]),
  );
}

function passedOn(proven: Proven): string | undefined {
  return typeof proven !== 'string' && proven.head.ok && proven.base?.ok
    ? `new tests pass on the base code: ${proven.added.join(', ')}`
    : undefined;
}

export function passedOnBase(
  proven: Proven,
  parts: Record<string, Proven>,
): string | undefined {
  const reasons = [
    passedOn(proven),
    ...Object.entries(parts).map(([name, part]) => {
      const why = passedOn(part);
      return why && `${name}: ${why}`;
    }),
  ].filter((why) => why !== undefined);
  return reasons.length === 0 ? undefined : reasons.join('; ');
}
