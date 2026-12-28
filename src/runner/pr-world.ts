import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { started } from './world.ts';

export function withEvidence(
  world: World,
  check = 'grep -q "on \\`$1\\`" "$0"',
): void {
  const file = join(world.repo, '.igor', 'config.json');
  const cfg = parseJson(readFileSync(file, 'utf8'), file);
  writeFileSync(
    file,
    JSON.stringify({
      ...(isRecord(cfg) ? cfg : {}),
      bodyCheck: [
        'sh',
        '-c',
        check,
        '{file}',
        '{sha}',
      ],
      evidence: [
        'sh',
        '-c',
        'echo "## Evidence $0..$1"',
        '{base}',
        '{head}',
      ],
    }),
  );
}

export async function toPr(world: World): Promise<void> {
  started(world);
  for (let i = 0; i < 4; i += 1) {
    await world.work();
  }
}

export function checksSay(world: World, bucket: string): void {
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket,
        name: 'check',
      },
    ]),
  );
}

export function edits(world: World): string[] {
  return world.gh
    .calls()
    .filter((c) => c.args[1] === 'edit')
    .map((c) => c.stdin);
}

export function shaOf(world: World): string {
  return git(world.repo, 'rev-parse', '--short=7', 'igor/1-add-a-dark-mode');
}

export async function opened(world: World): Promise<string> {
  await toPr(world);
  await world.work();
  return world.gh.calls().find((c) => c.args[1] === 'create')?.stdin ?? '';
}
