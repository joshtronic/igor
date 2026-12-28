import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runGates } from '../gates/index.ts';
import { gitOutput, removeWorktree, worktreeOf } from '../git/index.ts';
import type { Shot } from '../visual/index.ts';
import {
  findBrowser,
  isAnswering,
  screenshots,
  startApp,
} from '../visual/index.ts';
import type { Ctx } from './types.ts';

const answerMs = 60_000;

export type Captured = Shot[] | string;

export type Visual = {
  base: Captured;
  head: Captured;
};

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^\[\w+\] /, '');
}

async function captured(
  ctx: Ctx,
  dir: string,
  outDir: string,
): Promise<Captured> {
  const { cfg, deps } = ctx;
  const visual = cfg.visual;
  if (visual === undefined || cfg.run === undefined) {
    return 'no run gate';
  }
  mkdirSync(outDir, {
    recursive: true,
  });
  const app = await startApp(cfg.run, dir, visual.url, join(outDir, 'app.log'));
  using stop = new DisposableStack();
  stop.defer(app.stop);
  if (!(await isAnswering(app.url, answerMs, app.hasExited))) {
    return app.hasExited()
      ? `the run gate exited before ${visual.url} answered`
      : `the run gate didn't answer on ${visual.url} in 60 s`;
  }
  return screenshots(
    deps.browserBin ?? findBrowser(Bun.which, existsSync) ?? 'chromium',
    app.url,
    visual.pages,
    outDir,
    deps.ffmpegBin ?? 'ffmpeg',
  ).catch(messageOf);
}

async function baseCaptured(
  ctx: Ctx,
  head: string,
  outDir: string,
): Promise<Captured> {
  const { cfg, project } = ctx;
  const dir = `${head}-visual`;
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
  runGates(
    {
      checks: [],
      gates: cfg.gates.filter((gate) => gate.name === 'install'),
    },
    dir,
    join(outDir, 'install'),
  );
  const shots = await captured(ctx, dir, outDir);
  removeWorktree(project.path, dir);
  return shots;
}

export async function visualOf(
  ctx: Ctx,
  logDir: string,
): Promise<Visual | string | undefined> {
  const { cfg, deps, item } = ctx;
  if (cfg.visual === undefined) {
    return undefined;
  }
  if (cfg.run === undefined) {
    return 'no run gate in AGENTS.md';
  }
  const head = worktreeOf(deps.stateDir, item.id);
  const outDir = join(logDir, 'visual');
  return {
    base: await baseCaptured(ctx, head, join(outDir, 'base')),
    head: await captured(ctx, head, join(outDir, 'head')),
  };
}
