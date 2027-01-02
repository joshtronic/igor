import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { compare, verify } from './verify.ts';

const count = readdirSync(join(import.meta.dir, 'build')).filter((name) =>
  name.endsWith('.acceptance.test.ts'),
).length;

test('starters pass baseline and fail acceptance until fixed', () => {
  expect(verify()).toEqual({
    reference: count,
    total: count,
    unchanged: 0,
  });
}, 30_000);

test('a model that changes nothing fails all tasks with usage', async () => {
  const lines = await Array.fromAsync(
    compare({
      brief: 'Build',
      engine: {
        run: async () => ({
          result: 'success',
          usage: {
            inputTokens: 2,
            outputTokens: 3,
          },
        }),
      },
      model: 'local/fake',
      schema: {},
    }),
  );
  expect(lines).toHaveLength(count);
  for (const line of lines) {
    expect(line).toContain('"passed":false');
    expect(line).toContain('"tokens":5');
  }
});

test('a missing submission gets no credit', async () => {
  const results = compare({
    brief: 'Build',
    engine: {
      run: async ({ cwd }) => {
        unlinkSync(join(cwd, 'money.ts'));
        return {
          result: 'success',
        };
      },
    },
    model: 'local/missing',
    schema: {},
  });
  const first = await results.next();
  expect(first.value).toContain('"passed":false');
});

test('CI refuses live model comparisons before running models', () => {
  const result = spawnSync(
    process.execPath,
    [
      'benchmarks/compare.ts',
      'local/fake',
    ],
    {
      encoding: 'utf8',
      env: {
        CI: 'true',
      },
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Live comparisons are disabled in CI');
});
