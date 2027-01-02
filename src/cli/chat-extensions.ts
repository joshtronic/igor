import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function chatExtensions(dir: string): string[] {
  const args: string[] = [];
  for (const name of [
    'pi-retry.ts',
    'pi-source.ts',
  ]) {
    const path = join(dir, name);
    if (existsSync(path)) {
      args.push('-e', path);
    }
  }
  return args;
}
