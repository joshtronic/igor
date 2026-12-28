import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Engine } from '../engine/index.ts';
import { igorVersion } from '../machine/index.ts';
import type { Made } from './types.ts';

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

export function madeBy(engine: Engine, brief: string, cwd: string): Made {
  const rules = join(cwd, 'AGENTS.md');
  return {
    brief: hashOf(brief),
    engine: engine.name,
    igor: igorVersion(),
    rules: existsSync(rules) ? hashOf(readFileSync(rules, 'utf8')) : 'none',
    ...(engine.model
      ? {
          model: engine.model,
        }
      : {}),
  };
}
