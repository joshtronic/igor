import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function briefs(): Record<string, string> {
  return Object.fromEntries(
    [
      'build',
      'onboard',
      'review',
    ].map((step) => [
      step,
      readFileSync(join(import.meta.dir, `${step}.md`), 'utf8'),
    ]),
  );
}
