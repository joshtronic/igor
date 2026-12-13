import { expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { followLog } from './follow.ts';

const recorded = readFileSync(
  join(import.meta.dir, '../engine/fixtures/turn-limit.jsonl'),
  'utf8',
)
  .split('\n')
  .filter(Boolean);

function logPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'igor-watch-')), '1-build.jsonl');
}

test('follows a growing log, half lines too, until its result', async () => {
  const path = logPath();
  const pending = recorded.map((line) => `${line}\n`);
  const out: string[] = [];
  let polls = 0;
  await followLog(path, {
    isLive: () => true,
    out: (line) => out.push(line),
    sleep: () => {
      polls += 1;
      const next = pending.shift() ?? '';
      appendFileSync(path, next.slice(0, 40));
      appendFileSync(path, next.slice(40));
      return Promise.resolve();
    },
  });
  expect(out).toEqual([
    '→ Write a.txt',
    '■ turn_limit: Reached maximum number of turns (1)',
  ]);
  expect(polls).toBe(recorded.length);
});

test('a run that stops without a result says so', async () => {
  const path = logPath();
  appendFileSync(path, `${recorded[1]}\n`);
  const out: string[] = [];
  await followLog(path, {
    isLive: () => false,
    out: (line) => out.push(line),
    sleep: () => Promise.reject('should not wait'),
  });
  expect(out).toEqual([
    '→ Write /tmp/igor-fixture/work/a.txt',
    '■ the run ended without a result',
  ]);
});

test('a run that never wrote its log says so', async () => {
  const out: string[] = [];
  await followLog(logPath(), {
    isLive: () => false,
    out: (line) => out.push(line),
    sleep: () => Promise.resolve(),
  });
  expect(out).toEqual([
    '■ the run ended without writing its log',
  ]);
});
