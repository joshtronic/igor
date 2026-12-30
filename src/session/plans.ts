import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function plansDir(stateDir: string, key: string): string {
  return join(stateDir, 'plans', key);
}

export function planFiles(dir: string): Record<string, string> {
  const docs = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .toSorted()
    : [];
  return Object.fromEntries(
    docs.map((f) => [
      f,
      readFileSync(join(dir, f), 'utf8'),
    ]),
  );
}
