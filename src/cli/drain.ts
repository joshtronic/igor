import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function drainFile(stateDir: string): string {
  return join(stateDir, 'draining');
}

export function isDraining(stateDir: string): boolean {
  return existsSync(drainFile(stateDir));
}

export function startDrain(stateDir: string): void {
  writeFileSync(drainFile(stateDir), `${new Date().toISOString()}\n`);
}

export function endDrain(stateDir: string): void {
  rmSync(drainFile(stateDir), {
    force: true,
  });
}
