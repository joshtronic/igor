import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coverageReport, drift, linesCovered } from './coverage.ts';

type Files = Parameters<typeof coverageReport>[0];

const lcov = [
  'SF:src/a.ts',
  'LF:10',
  'LH:9',
  'end_of_record',
  'SF:src/b.ts',
  'LF:30',
  'LH:30',
  'end_of_record',
].join('\n');

test('lines covered adds up every file in the lcov report', () => {
  expect(linesCovered(lcov)).toBe(97.5);
});

test('an empty lcov report is a failure, not 100%', () => {
  expect(() => linesCovered('')).toThrow(/no coverage/);
});

test('coverage within half a point of the baseline is no drift', () => {
  expect(drift(97.5, 97.9)).toBeUndefined();
  expect(drift(98.4, 97.9)).toBeUndefined();
});

test('coverage that falls more than half a point is drift', () => {
  expect(drift(97.3, 97.9)).toBe('line coverage fell from 97.9% to 97.3%');
});

test('coverage that rises more than half a point moves the baseline', () => {
  expect(drift(98.5, 97.9)).toBe(
    'line coverage rose from 97.9% to 98.5%; run bun run coverage --update',
  );
});

async function withFiles(
  baseline: string,
  fn: (files: Files) => unknown,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'igor-coverage-'));
  const files = {
    baseline: join(dir, 'baseline.json'),
    lcov: join(dir, 'lcov.info'),
  };
  await Bun.write(files.lcov, lcov);
  await Bun.write(files.baseline, baseline);
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() =>
    rm(dir, {
      force: true,
      recursive: true,
    }),
  );
  await fn(files);
}

test('the coverage report passes when there is no drift', async () => {
  await withFiles('{"lines": 97.5}', async (files) => {
    expect(await coverageReport(files, false)).toEqual({
      code: 0,
      stderr: [],
      stdout: [
        'line coverage 97.5% (baseline 97.5%)',
      ],
    });
  });
});

test('the coverage report fails on drift', async () => {
  await withFiles('{"lines": 99}', async (files) => {
    const report = await coverageReport(files, false);
    expect(report.code).toBe(1);
    expect(report.stderr).toEqual([
      'line coverage fell from 99% to 97.5%',
    ]);
  });
});

test('updating the coverage baseline writes the current number', async () => {
  await withFiles('{"lines": 50}', async (files) => {
    expect((await coverageReport(files, true)).code).toBe(0);
    expect(await Bun.file(files.baseline).text()).toBe('{ "lines": 97.5 }\n');
  });
});

test('a coverage baseline without a lines number is refused', async () => {
  await withFiles('{}', async (files) => {
    await expect(coverageReport(files, false)).rejects.toThrow(/lines number/);
  });
});
