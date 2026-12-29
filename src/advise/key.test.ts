import { expect, test } from 'bun:test';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeCurl } from '../testing/index.ts';
import type { KeyBins } from './index.ts';
import { keyProblem } from './index.ts';

function signedIn(
  key: string,
  data?: object,
): Required<KeyBins> & {
  dir: string;
} {
  const [curl, dir] = fakeCurl();
  const pi = join(dir, 'pi');
  writeFileSync(pi, `#!/bin/sh\n[ -n '${key}' ] || exit 1\necho '${key}'\n`);
  chmodSync(pi, 0o755);
  writeFileSync(
    join(dir, 'key.json'),
    JSON.stringify({
      data,
    }),
  );
  return {
    curl,
    dir,
    pi,
  };
}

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
    expect(keyProblem(signedIn(key, data))).toBe(problem);
  }
});

test('a limited key with money left passes, sent as a header only', () => {
  const bins = signedIn('sk-or-test', {
    limit: 5,
    limit_remaining: 4.5,
  });
  expect(keyProblem(bins)).toBeUndefined();
  const calls = readFileSync(join(bins.dir, 'calls'), 'utf8');
  expect(calls).toBe('GET https://us.openrouter.ai/api/v1/key\n');
  expect(calls).not.toContain('sk-or-test');
});

test('a pi or curl that cannot run says so', () => {
  const bins = signedIn('sk-or-test', {});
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
