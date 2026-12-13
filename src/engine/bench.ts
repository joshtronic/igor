import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRequest } from './index.ts';

export function request(over: Partial<RunRequest> = {}): RunRequest {
  const dir = mkdtempSync(join(tmpdir(), 'igor-engine-'));
  return {
    allowHosts: [
      'registry.npmjs.org',
    ],
    brief: 'You answer questions.',
    context: 'What is 2 + 2?',
    cwd: dir,
    logPath: join(dir, 'run.log'),
    maxTurns: 3,
    schema: {
      type: 'object',
    },
    step: 'brainstorm',
    timeoutMs: 5_000,
    ...over,
  };
}

export function bin(script: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'igor-bin-')), 'claude');
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

export function token(mode = 0o600): string {
  const path = join(mkdtempSync(join(tmpdir(), 'igor-token-')), 'token');
  writeFileSync(path, 'tok-123\n');
  chmodSync(path, mode);
  return path;
}
