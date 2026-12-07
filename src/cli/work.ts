import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { claudeEngine } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import { waitingLine } from '../inbox/index.ts';
import type { Worked } from '../runner/index.ts';
import { withLock, workOnce } from '../runner/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './commands.ts';

function workedLine(done: Worked): string {
  const why = done.reason === undefined ? '' : `: ${done.reason}`;
  return `#${done.itemId} ${done.step}: ${done.outcome}${why}`;
}

export async function work(c: Ctx): Promise<number> {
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
    stateDir: c.env.stateDir,
    store: c.store,
  };
  const once = c.args.includes('--once');
  return await withLock(c.env.stateDir, async () => {
    let said = '';
    do {
      const done = await workOnce(deps);
      const line = done
        ? workedLine(done)
        : waitingLine(c.store, changeWorkflow);
      if (line !== said) {
        c.io.out(line);
      }
      said = done ? '' : line;
      if (!(done || once)) {
        await c.io.sleep(10000);
      }
    } while (!once);
    return 0;
  });
}
