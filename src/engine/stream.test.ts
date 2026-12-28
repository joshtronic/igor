import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStream } from './stream.ts';

const fixtures = join(import.meta.dir, 'fixtures');

function fixture(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean);
}

function streamOf(lines: string[]): ReturnType<typeof parseStream> {
  const notes: string[] = [];
  const parsed = parseStream(lines, (note) => notes.push(note));
  expect(notes).toEqual([]);
  return parsed;
}

test('a recorded success carries the structured artifact and usage', () => {
  expect(streamOf(fixture('success'))).toEqual({
    artifact: {
      answer: '4',
    },
    result: 'success',
    usage: {
      inputTokens: 2,
      outputTokens: 52,
      toolErrors: 0,
      turns: 2,
    },
  });
});

test('a tool call the hooks refused counts as a tool error', () => {
  const refused = JSON.stringify({
    message: {
      content: [
        {
          content: 'Builds can not change the rules',
          is_error: true,
          type: 'tool_result',
        },
      ],
      role: 'user',
    },
    type: 'user',
  });
  const lines = fixture('success');
  expect(
    streamOf([
      refused,
      refused,
      ...lines,
    ]).usage?.toolErrors,
  ).toBe(2);
});

test('a recorded turn limit is turn_limit with its reason', () => {
  expect(streamOf(fixture('turn-limit'))).toMatchObject({
    reason: 'Reached maximum number of turns (1)',
    result: 'turn_limit',
  });
});

test('an artifact that ignored the schema still comes back as success', () => {
  const parsed = streamOf(fixture('bad-artifact'));
  expect(parsed.result).toBe('success');
  expect(typeof parsed.artifact).toBe('string');
});

test('a recorded outage is api_unavailable with the error', () => {
  expect(streamOf(fixture('api-unavailable'))).toMatchObject({
    reason: expect.stringContaining('ECONNREFUSED'),
    result: 'api_unavailable',
  });
});

test('a rejected rate limit is usage_limit with when it resets', () => {
  expect(streamOf(fixture('usage-limit.synthetic'))).toMatchObject({
    result: 'usage_limit',
    retryAt: '2026-12-06T07:00:00.000Z',
  });
});

test('a stream with no result is a crash', () => {
  expect(
    parseStream(
      [
        '{"type":"system","subtype":"init"}',
        'not json',
      ],
      () => undefined,
    ),
  ).toEqual({
    reason: 'no result event',
    result: 'crash',
  });
});

test('any other error result is a crash with its text', () => {
  expect(
    streamOf([
      '[1]',
      '{"type":"result","is_error":true,"result":"Something else broke"}',
    ]),
  ).toMatchObject({
    reason: 'Something else broke',
    result: 'crash',
  });
});

test('a stream line that is not JSON is noted, not dropped', () => {
  const notes: string[] = [];
  parseStream(
    [
      '{"type":"system","subtype":"init"}',
      '{"type":"assis',
      '',
    ],
    (note) => notes.push(note),
  );
  expect(notes).toHaveLength(1);
  expect(notes[0]).toStartWith(
    'igor: stream line 2 is not JSON: [json] a stream line is not valid JSON',
  );
});
