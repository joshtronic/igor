import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';
import { parseGates } from '../project/index.ts';
import { configFile } from './config.ts';

export function setGates(
  repo: string,
  lines: string[] = [],
  configDir?: string,
): void {
  const agents = join(repo, 'AGENTS.md');
  writeFileSync(
    agents,
    [
      '## Gates',
      '',
      '```gates',
      ...lines,
      '```',
      '',
    ].join('\n'),
  );
  const file = configFile(repo, configDir);
  if (!existsSync(file)) {
    return;
  }
  const data = parseJson(readFileSync(file, 'utf8'), file);
  writeFileSync(
    file,
    JSON.stringify({
      ...(isRecord(data) ? data : {}),
      gates: parseGates(readFileSync(agents, 'utf8'), agents),
    }),
  );
}
