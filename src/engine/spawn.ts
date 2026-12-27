import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRequest, RunResult } from './index.ts';
import { logged } from './logged.ts';
import { killGroup, track, untrack } from './runs.ts';
import type { Note } from './stream.ts';

export type Launch = {
  argv: string[];
  env: Record<string, string | undefined>;
  parse: (lines: string[], note: Note) => Omit<RunResult, 'log'>;
};

function finished(
  launch: Launch,
  out: string,
  err: string,
  log: string,
): RunResult {
  const parsed = launch.parse(out.split('\n'), (note) =>
    appendFileSync(log, `${note}\n`),
  );
  if (parsed.result !== 'crash') {
    return {
      ...parsed,
      log,
    };
  }
  return {
    ...parsed,
    log,
    reason: [
      parsed.reason,
      err.trim(),
    ]
      .filter(Boolean)
      .join(': '),
  };
}

export async function spawnRun(
  req: RunRequest,
  launch: Launch,
): Promise<RunResult> {
  const child = Bun.spawn(launch.argv, {
    cwd: req.cwd,
    detached: true,
    env: launch.env,
    stderr: 'pipe',
    stdin: new Blob([
      req.context,
    ]),
    stdout: 'pipe',
  });
  track(child.pid);
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    killGroup(child.pid);
  }, req.timeoutMs);
  const out = await logged(child.stdout, req.logPath);
  const err = await new Response(child.stderr).text();
  await child.exited;
  untrack(child.pid);
  clearTimeout(timer);
  return isLate
    ? {
        log: req.logPath,
        reason: `no result within ${req.timeoutMs}ms`,
        result: 'timeout',
      }
    : finished(launch, out, err, req.logPath);
}

export function scratchDir(): Disposable & {
  path: string;
} {
  const path = mkdtempSync(join(tmpdir(), 'igor-run-'));
  return {
    path,
    [Symbol.dispose]: (): void =>
      rmSync(path, {
        force: true,
        recursive: true,
      }),
  };
}

export function runFiles(
  dir: string,
  brief: string,
  settings: object,
): {
  brief: string;
  settings: string;
} {
  const files = {
    brief: join(dir, 'brief.md'),
    settings: join(dir, 'settings.json'),
  };
  writeFileSync(files.brief, brief);
  writeFileSync(files.settings, JSON.stringify(settings));
  return files;
}
