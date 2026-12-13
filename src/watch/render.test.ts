import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRender } from './render.ts';

const fixtures = join(import.meta.dir, '../engine/fixtures');

function shown(lines: string[]): string[] {
  const render = createRender();
  return lines.flatMap((line) => render.line(line));
}

function fixture(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean);
}

test('a tool call is one line, its path relative to the run', () => {
  expect(shown(fixture('turn-limit'))).toEqual([
    '→ Write a.txt',
    '■ turn_limit: Reached maximum number of turns (1)',
  ]);
});

test('assistant text shows as it was written; a success closes', () => {
  expect(shown(fixture('bad-artifact'))).toEqual([
    'Banana.',
    'Banana.',
    '',
    expect.stringMatching(/^\(My instructions for this session/),
    '■ success',
  ]);
});

test('api retries count up and the outage closes the run', () => {
  const seen = shown(fixture('api-unavailable'));
  expect(seen[0]).toBe('… API retry 1/10');
  expect(seen.at(-1)).toStartWith('■ api_unavailable: API Error');
});

test('a failed tool shows its first line marked as an error', () => {
  const failed = {
    message: {
      content: [
        {
          content: [
            {
              text: 'Exit code 1\nmore detail',
              type: 'text',
            },
          ],
          is_error: true,
          tool_use_id: 'toolu_1',
          type: 'tool_result',
        },
      ],
      role: 'user',
    },
    type: 'user',
  };
  const inText = {
    ...failed,
    message: {
      content: [
        {
          ...failed.message.content[0],
          content: 'Exit code 2',
        },
      ],
    },
  };
  expect(
    shown([
      JSON.stringify(failed),
      JSON.stringify(inText),
      ...fixture('success').slice(2, 3),
    ]),
  ).toEqual([
    '✗ Exit code 1',
    '✗ Exit code 2',
  ]);
});

test('a long command is cut to one short line', () => {
  const call = {
    message: {
      content: [
        {
          input: {
            command: `echo ${'x'.repeat(200)}\necho two`,
          },
          name: 'Bash',
          type: 'tool_use',
        },
      ],
    },
    type: 'assistant',
  };
  const [line = ''] = shown([
    JSON.stringify(call),
  ]);
  expect(line).toStartWith('→ Bash echo xxx');
  expect(line).toEndWith('…');
  expect(line.length).toBeLessThanOrEqual(82);
});

test('lines igor wrote itself pass through; the run is done at result', () => {
  const render = createRender();
  expect(render.line('igor: stream line 1 is not JSON')).toEqual([
    'igor: stream line 1 is not JSON',
  ]);
  expect(render.isDone()).toBe(false);
  for (const line of fixture('success')) {
    render.line(line);
  }
  expect(render.isDone()).toBe(true);
});
