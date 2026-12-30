import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type OnExit = (done: () => void) => unknown;

function onProcessExit(done: () => void): unknown {
  return process.on('exit', done);
}

export function ownTmp(
  env: Record<string, string | undefined> = process.env,
  onExit: OnExit = onProcessExit,
): string {
  const run = mkdtempSync(join(tmpdir(), 'igor-tests-'));
  env.TMPDIR = run;
  onExit(() => {
    rmSync(run, {
      force: true,
      recursive: true,
    });
  });
  return run;
}
