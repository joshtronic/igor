import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function scratchDir(cleanup: DisposableStack): string {
  const scratch = mkdtempSync(join(tmpdir(), 'igor-scratch-'));
  cleanup.adopt(scratch, (path) =>
    rmSync(path, {
      force: true,
      recursive: true,
    }),
  );
  return scratch;
}
