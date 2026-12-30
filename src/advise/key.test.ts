import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openRouterBins } from '../testing/index.ts';
import { keyProblem } from './index.ts';

test('the key must be signed in, limited and not spent', () => {
  for (const [key, data, problem] of [
    [
      '',
      {},
      'pi has no OpenRouter key: pi auth login openrouter --no-browser',
    ],
    [
      'sk-or-other',
      {},
      'OpenRouter answered 401 for the key',
    ],
    [
      'sk-or-test',
      {
        limit: null,
      },
      'the OpenRouter key has no spending limit; set one on its page',
    ],
    [
      'sk-or-test',
      {
        limit: 5,
        limit_remaining: 0,
      },
      'the OpenRouter key has spent its limit',
    ],
  ] as const) {
    expect(keyProblem(openRouterBins(key, data))).toBe(problem);
  }
});

test('a limited key with money left passes, sent as a header only', () => {
  const bins = openRouterBins('sk-or-test', {
    limit: 5,
    limit_remaining: 4.5,
  });
  expect(keyProblem(bins)).toBeUndefined();
  const calls = readFileSync(join(bins.dir, 'calls'), 'utf8');
  expect(calls).toBe('GET https://us.openrouter.ai/api/v1/key\n');
  expect(calls).not.toContain('sk-or-test');
});

test('a pi or curl that cannot run says so', () => {
  const bins = openRouterBins('sk-or-test', {});
  const gone = join(bins.dir, 'gone');
  for (const missing of [
    {
      pi: gone,
    },
    {
      curl: gone,
    },
  ]) {
    expect(
      keyProblem({
        ...bins,
        ...missing,
      }),
    ).toStartWith(`${gone} did not run: `);
  }
});
