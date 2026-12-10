import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { claudeEngine } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import { waitingLine } from '../inbox/index.ts';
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

function projectsOf(c: Ctx): Locked[] {
  const all = c.store.projects();
  const at = c.args.indexOf('--project');
  if (at < 0) {
    return all;
  }
  const name = c.args[at + 1] ?? '';
  const found = all.find((p) => p.name === name);
  if (!found) {
    throw new IgorError('cli', `no project named ${name}`);
  }
  return [
    found,
  ];
}

export async function work(c: Ctx): Promise<number> {
  const isOne = c.args.includes('--project') || c.args.includes('--once');
  if (!isOne && c.io.start) {
    return await supervise(c.io, c.store, c.io.start);
  }
  const projects = projectsOf(c);
  const tokenFile = join(c.env.configDir, 'claude-token');
  if (!existsSync(tokenFile)) {
    throw new IgorError(
      'cli',
      [
        `no token at ${tokenFile};`,
        'save one from claude setup-token there, mode 600',
      ].join(' '),
    );
  }
  const deps = {
    briefs: briefs(),
    engine: claudeEngine({
      tokenFile,
      claudeBin: c.env.claudeBin,
    }),
    ghBin: c.env.ghBin,
    projectId: c.args.includes('--project') ? projects[0]?.id : undefined,
    self: selfCommand(c.env.stateDir, undefined),
    stateDir: c.env.stateDir,
    store: c.store,
  };
  const once = c.args.includes('--once');
  return await withLock(c.env.stateDir, projects, async () => {
    let said = '';
    do {
      const done = await workOnce(deps);
      const line = done
        ? workedLine(done)
        : waitingLine(c.store, changeWorkflow, deps.projectId);
      if (line !== said) {
        c.io.out(line);
      }
      said = done ? '' : line;
      if (!(done || once)) {
        await c.io.sleep(10_000);
      }
    } while (!once);
    return 0;
  });
}
