import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRender } from './render.ts';

const fixtures = join(import.meta.dir, '../engine/fixtures');

function shown(name: string): string[] {
  const render = createRender();
  const lines = readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean);
  const out = lines.flatMap((line) => render.line(line));
  expect(render.isDone()).toBe(true);
  return out;
}

test('a pi run shows its tools, its errors, what it said and its end', () => {
  expect(shown('pi-success')).toEqual([
    '→ bash echo hi',
    '→ submit_result',
    '■ success',
  ]);
  expect(shown('pi-blocked')).toEqual([
    '→ bash echo blockme',
    '✗ nope',
    'ok',
    '■ crash: pi finished without calling submit_result',
  ]);
  const limited = shown('pi-usage-limit');
  expect(limited.slice(0, 3)).toEqual([
    '… retry 1/3',
    '… retry 2/3',
    '… retry 3/3',
  ]);
  expect(limited.at(-1)).toStartWith('■ usage_limit: 429: {"message"');
});
