import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { parseJson } from '../json/index.ts';
import { logError } from './index.ts';

const now = new Date('2026-12-04T12:00:00Z');

function logged(error: unknown): {
  entries: unknown[];
  line: string;
  path: string;
} {
  const dir = join(mkdtempSync(join(tmpdir(), 'igor-log-')), 'state');
  const line = logError(dir, error, now);
  const path = join(dir, 'igor.log');
  const entries = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => parseJson(l, 'a log line'));
  return {
    entries,
    line,
    path,
  };
}

test('an error goes to igor.log as one JSON line with its area', () => {
  const { entries, line, path } = logged(
    new IgorError('engine', 'claude is missing'),
  );
  expect(entries).toEqual([
    expect.objectContaining({
      area: 'engine',
      at: '2026-12-04T12:00:00.000Z',
      message: '[engine] claude is missing',
      stack: expect.stringContaining('log.test.ts'),
    }),
  ]);
  expect(line).toBe(`igor: [engine] claude is missing (logged to ${path})`);
});

test('a failed cleanup keeps the error it would have hidden', () => {
  function work(): void {
    using cleanup = new DisposableStack();
    cleanup.defer(() => {
      throw new IgorError('engine', 'cannot remove the scratch folder');
    });
    throw new IgorError('engine', 'the run failed');
  }
  let thrown: unknown;
  try {
    work();
  } catch (error) {
    thrown = error;
  }
  const { entries, line } = logged(thrown);
  expect(entries[0]).toMatchObject({
    cause: {
      message: '[engine] cannot remove the scratch folder',
    },
    suppressed: {
      message: '[engine] the run failed',
    },
  });
  expect(line).toStartWith('igor: [engine] the run failed (logged to');
});

test('an error that wraps another logs its cause', () => {
  const error = new TypeError('outer', {
    cause: new RangeError('inner'),
  });
  expect(logged(error).entries[0]).toMatchObject({
    cause: {
      message: 'inner',
    },
    message: 'outer',
  });
});

test('a thrown value that is not an error is logged as text', () => {
  expect(logged('just a string').entries).toEqual([
    {
      at: '2026-12-04T12:00:00.000Z',
      message: 'just a string',
    },
  ]);
});

test('igor.log is readable only by its owner', () => {
  expect(statSync(logged(new RangeError('x')).path).mode & 0o777).toBe(0o600);
});
