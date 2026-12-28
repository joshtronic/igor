import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitOutput } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

const root = join(import.meta.dir, '..', '..');

export function igorVersion(): string {
  const file = join(root, 'package.json');
  const manifest = parseJson(readFileSync(file, 'utf8'), file);
  const version = isRecord(manifest) ? String(manifest.version) : 'unknown';
  const sha = existsSync(join(root, '.git'))
    ? gitOutput(root, [
        'rev-parse',
        '--short',
        'HEAD',
      ])
    : undefined;
  return sha ? `${version}+${sha.trim()}` : version;
}
