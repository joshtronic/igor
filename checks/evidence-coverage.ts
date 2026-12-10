import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../src/json/index.ts';
import { linesCovered } from './coverage.ts';
import type { Added } from './evidence-diff.ts';

function baseline(root: string): number | undefined {
  const file = join(root, 'checks', 'coverage-baseline.json');
  if (!existsSync(file)) {
    return undefined;
  }
  const json = parseJson(readFileSync(file, 'utf8'), 'coverage baseline');
  return isRecord(json) && typeof json.lines === 'number'
    ? json.lines
    : undefined;
}

function signed(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded >= 0 ? `+${rounded}` : `${rounded}`;
}

function total(root: string, lcov: string): string {
  const now = linesCovered(lcov);
  const was = baseline(root);
  const against =
    was === undefined ? '' : ` (baseline ${was}%, ${signed(now - was)})`;
  return `📈 Coverage ${now}%${against}`;
}

function hits(lcov: string): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  let lines = new Map<number, number>();
  for (const row of lcov.split('\n')) {
    if (row.startsWith('SF:')) {
      lines = new Map();
      out.set(row.slice(3), lines);
    } else if (row.startsWith('DA:')) {
      const [line = '0', count = '0'] = row.slice(3).split(',');
      lines.set(Number(line), Number(count));
    }
  }
  return out;
}

function bar(percent: number): string {
  const green = Math.round(percent / 10);
  return `${'🟩'.repeat(green)}${'🟥'.repeat(10 - green)}`;
}

function changed(lcov: string, added: Added): string {
  const covered = hits(lcov);
  let tracked = 0;
  let hit = 0;
  for (const [file, lines] of added) {
    for (const line of lines) {
      const count = covered.get(file)?.get(line);
      tracked += count === undefined ? 0 : 1;
      hit += count ? 1 : 0;
    }
  }
  if (tracked === 0) {
    return '🎯 No changed lines that coverage tracks';
  }
  const percent = Math.round((hit / tracked) * 100);
  const share = `${percent}% (${hit}/${tracked})`;
  return `🎯 Changed lines covered: ${bar(percent)} ${share}`;
}

export function coverage(root: string, lcov: string, added: Added): string[] {
  return lcov === ''
    ? []
    : [
        total(root, lcov),
        changed(lcov, added),
      ];
}
