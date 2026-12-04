import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function rolePrompts(): Record<string, string> {
  return Object.fromEntries(
    [
      'builder',
      'pm',
    ].map((role) => [
      role,
      readFileSync(join(import.meta.dir, `${role}-prompt.txt`), 'utf8'),
    ]),
  );
}
