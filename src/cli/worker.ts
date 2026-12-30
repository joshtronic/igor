import {
  holdWorker,
  logTo,
  startWorker,
  stopWorker,
  workerFiles,
  workerPid,
} from './background.ts';
import { crashFile } from './crashes.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';
import { isDraining } from './drain.ts';
import { releaseOf } from './release.ts';
import { refuseOffService } from './server.ts';
import { supervise } from './supervise.ts';

function status(ctx: Ctx): string {
  const pid = workerPid(ctx.env.stateDir);
  const { log } = workerFiles(ctx.env.stateDir);
  return pid === undefined
    ? `worker down; log ${log}`
    : `worker up (pid ${pid}); log ${log}`;
}

function start(ctx: Ctx): string {
  refuseOffService(ctx);
  if (!ctx.io.detach) {
    refuse('this igor cannot start a background worker');
  }
  const started = startWorker(ctx.env.stateDir, ctx.io.detach);
  const { log } = workerFiles(ctx.env.stateDir);
  return started.isNew
    ? `worker started (pid ${started.pid}); log ${log}`
    : `worker already up (pid ${started.pid})`;
}

function stop(ctx: Ctx): string {
  const pid = stopWorker(ctx.env.stateDir);
  return pid === undefined
    ? 'worker is not running'
    : `worker stopped (pid ${pid})`;
}

async function run(ctx: Ctx): Promise<number> {
  if (!ctx.io.start) {
    refuse('this igor cannot run the worker');
  }
  using _held = holdWorker(ctx.env.stateDir);
  const out = logTo(workerFiles(ctx.env.stateDir).log);
  out(`worker started (pid ${process.pid})`);
  return await supervise(
    {
      out,
      sleep: ctx.io.sleep,
    },
    ctx.store,
    ctx.io.start,
    {
      crashFile: crashFile(ctx.env.stateDir),
      isDraining: () => isDraining(ctx.env.stateDir),
      release: releaseOf(ctx, out),
    },
  );
}

const said: Record<string, (ctx: Ctx) => string> = {
  start,
  status,
  stop,
};

export async function workerCommand(ctx: Ctx): Promise<number> {
  const [name = 'status'] = ctx.args;
  if (name === 'run') {
    return await run(ctx);
  }
  const answer = said[name];
  if (!answer) {
    return usage(ctx, 'worker [start | stop]');
  }
  ctx.io.out(answer(ctx));
  return 0;
}
