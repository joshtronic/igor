import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePiStream } from './pi-stream.ts';

const fixtures = join(import.meta.dir, 'fixtures');

function recorded(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.jsonl`), 'utf8').split('\n');
}

function parsed(
  lines: string[],
  maxTurns = 50,
): ReturnType<typeof parsePiStream> {
  return parsePiStream(lines, () => undefined, maxTurns);
}

function assistantError(message: string): string {
  return JSON.stringify({
    message: {
      errorMessage: message,
      role: 'assistant',
      stopReason: 'error',
    },
    type: 'message_end',
  });
}

const settled = JSON.stringify({
  aborted: false,
  type: 'agent_settled',
});

const turn = JSON.stringify({
  type: 'turn_start',
});

test('a submitted result is the artifact, with the tokens summed', () => {
  expect(parsed(recorded('pi-success'))).toEqual({
    artifact: {
      commit: 'abc',
      summary: 'done',
    },
    result: 'success',
    usage: {
      cost: 0,
      inputTokens: 200,
      outputTokens: 14,
      toolErrors: 0,
      turns: 2,
    },
  });
});

test('the cost pi counts is summed over the messages', () => {
  const costing = JSON.stringify({
    message: {
      role: 'assistant',
      usage: {
        cost: {
          total: 0.012_5,
        },
      },
    },
    type: 'message_end',
  });
  expect(
    parsed([
      costing,
      costing,
      settled,
    ]).usage?.cost,
  ).toBe(0.025);
});

test("a blocked run counts pi's failed tool calls", () => {
  expect(parsed(recorded('pi-blocked')).usage?.toolErrors).toBe(1);
});

test('a rate limit pi gave up on is a usage limit', () => {
  const ran = parsed(recorded('pi-usage-limit'));
  expect(ran.result).toBe('usage_limit');
  expect(ran.reason).toContain('Rate limit reached');
});

test('a used-up allowance waits until it resets', () => {
  const before = Date.now();
  const ran = parsed([
    assistantError(
      "429 You've reached your monthly Google AI Ultra allowance in "
        + 'third-party apps. Resets in 3d 4h. '
        + 'Learn more: https://ai.dev/connect',
    ),
    settled,
  ]);
  const wait = Date.parse(ran.retryAt ?? '') - before;
  expect(ran.result).toBe('usage_limit');
  expect(wait).toBeGreaterThanOrEqual(76 * 3_600_000);
  expect(wait).toBeLessThan(76 * 3_600_000 + 60_000);
  expect(
    Date.parse(
      parsed([
        assistantError('429 Monthly allowance reached (resets in 45m).'),
      ]).retryAt ?? '',
    ) - before,
  ).toBeLessThan(46 * 60_000);
  expect(parsed(recorded('pi-usage-limit')).retryAt).toBeUndefined();
});

test('a server error from the provider is an outage', () => {
  const ran = parsed([
    assistantError('503: overloaded'),
    settled,
  ]);
  expect(ran.result).toBe('api_unavailable');
});

test('any other provider error is a crash with its message', () => {
  const ran = parsed([
    assistantError('400: bad request'),
    settled,
  ]);
  expect(ran).toMatchObject({
    reason: '400: bad request',
    result: 'crash',
  });
});

test('a run that ends without submitting a result is a crash', () => {
  const ran = parsed(recorded('pi-blocked'));
  expect(ran).toMatchObject({
    reason: 'pi finished without calling submit_result',
    result: 'crash',
  });
});

test('more turns than allowed is a turn limit', () => {
  const ran = parsed(
    [
      turn,
      turn,
      turn,
      settled,
    ],
    2,
  );
  expect(ran).toMatchObject({
    reason: 'over 2 turns',
    result: 'turn_limit',
  });
});

test('a stream that stops before pi settles is a crash', () => {
  const ran = parsed([
    turn,
  ]);
  expect(ran).toMatchObject({
    reason: 'pi stopped before it settled',
    result: 'crash',
  });
});

test('a line that is not JSON is noted and skipped', () => {
  const notes: string[] = [];
  parsePiStream(
    [
      'not json',
      settled,
    ],
    (note) => notes.push(note),
    5,
  );
  expect(notes[0]).toContain('stream line 1 is not JSON');
});
