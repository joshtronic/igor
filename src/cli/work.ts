import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import type { Engine } from '../engine/index.ts';
import { claudeEngine, piEngine } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import { waitingLine } from '../inbox/index.ts';
import type { Engines } from '../machine/index.ts';
import { readEngine, readPermissions } from '../machine/index.ts';
import type { Locked, Worked } from '../runner/index.ts';
import { withLock, workOnce } from '../runner/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './commands.ts';
import { selfCommand } from './self.ts';
import { supervise } from './supervise.ts';

function workedLine(done: Worked): string {
  const why = done.reason === undefined ? '' : `: ${done.reason}`;
  return `#${done.itemId} ${done.step}: ${done.outcome}${why}`;
}

function projectsOf(ctx: Ctx): Locked[] {
  const all = ctx.store.projects();
  const at = ctx.args.indexOf('--project');
  if (at < 0) {
    return all;
  }
  const name = ctx.args[at + 1] ?? '';
  const found = all.find((p) => p.name === name);
  if (!found) {
    throw new IgorError('cli', `no project named ${name}`);
  }
  return [
    found,
  ];
}

export function engineOf(
  ctx: Ctx,
  choice: Engines = readEngine(ctx.env.configDir),
  model?: string,
): Engine {
  if (choice === 'pi') {
    return piEngine({
      model,
      piBin: ctx.env.piBin,
    });
  }
  const tokenFile = join(ctx.env.configDir, 'claude-token');
  if (!existsSync(tokenFile)) {
    throw new IgorError(
      'cli',
      [
        `no token at ${tokenFile};`,
        'save one from claude setup-token there, mode 600',
      ].join(' '),
    );
  }
  return claudeEngine({
    tokenFile,
    claudeBin: ctx.env.claudeBin,
    permissions: readPermissions(ctx.env.configDir),
  });
}

export async function work(ctx: Ctx): Promise<number> {
  const isOne = ctx.args.includes('--project') || ctx.args.includes('--once');
  if (!isOne && ctx.io.start) {
    return await supervise(ctx.io, ctx.store, ctx.io.start);
  }
  const projects = projectsOf(ctx);
  const deps = {
    briefs: briefs(),
    configDir: ctx.env.configDir,
    engine: engineOf(ctx),
    ghBin: ctx.env.ghBin,
    projectId: ctx.args.includes('--project') ? projects[0]?.id : undefined,
    self: selfCommand(ctx.env.stateDir, undefined),
    stateDir: ctx.env.stateDir,
    store: ctx.store,
  };
  const once = ctx.args.includes('--once');
  return await withLock(ctx.env.stateDir, projects, async () => {
    let said = '';
    do {
      const done = await workOnce(deps);
      const line = done
        ? workedLine(done)
        : waitingLine(ctx.store, changeWorkflow, deps.projectId);
      if (line !== said) {
        ctx.io.out(line);
      }
      said = done ? '' : line;
      if (!(done || once)) {
        await ctx.io.sleep(10_000);
      }
    } while (!once);
    return 0;
  });
}
