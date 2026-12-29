import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRender } from './render.ts';

const fixtures = join(import.meta.dir, '../engine/fixtures');

function fixture(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean);
}

function shown(lines: string[]): string[] {
  const render = createRender();
  return lines.flatMap((line) => render.line(line));
}

function said(...content: Record<string, unknown>[]): string {
  return JSON.stringify({
    message: {
      content,
      role: 'assistant',
    },
    type: 'message_end',
  });
}

test('a run shows its tools, its errors, what it said and its end', () => {
  expect(shown(fixture('pi-success'))).toEqual([
    '→ bash echo hi',
    '→ submit_result',
    '■ success',
  ]);
  expect(shown(fixture('pi-blocked'))).toEqual([
    '→ bash echo blockme',
    '✗ nope',
    'ok',
    '■ crash: pi finished without calling submit_result',
  ]);
  const limited = shown(fixture('pi-usage-limit'));
  expect(limited.slice(0, 3)).toEqual([
    '… retry 1/3',
    '… retry 2/3',
    '… retry 3/3',
  ]);
  expect(limited.at(-1)).toStartWith('■ usage_limit: 429: {"message"');
});

test('a tool call is one short line, its path relative to the run', () => {
  const lines = shown([
    JSON.stringify({
      cwd: '/work',
      type: 'session',
    }),
    said({
      arguments: {
        path: '/work/src/a.ts',
      },
      name: 'read',
      type: 'toolCall',
    }),
    said({
      arguments: {
        command: `echo ${'x'.repeat(200)}\necho two`,
      },
      name: 'bash',
      type: 'toolCall',
    }),
  ]);
  expect(lines[0]).toBe('→ read src/a.ts');
  expect(lines[1]).toStartWith('→ bash echo xxx');
  expect(lines[1]).toEndWith('…');
  expect(lines[1]?.length).toBeLessThanOrEqual(82);
});

test('lines igor wrote pass through; the run is done when settled', () => {
  const render = createRender();
  expect(render.line('igor: stream line 1 is not JSON')).toEqual([
    'igor: stream line 1 is not JSON',
  ]);
  expect(render.line('')).toEqual([]);
  expect(render.isDone()).toBe(false);
  for (const line of fixture('pi-success')) {
    render.line(line);
  }
  expect(render.isDone()).toBe(true);
});
