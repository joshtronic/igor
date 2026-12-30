import { withoutGitVars } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { usBase } from './routing.ts';

export const keySpent = 'the OpenRouter key has spent its limit';

export type KeyBins = {
  curl?: string;
  pi?: string;
};

function spawned(
  argv: string[],
  stdin?: string,
): {
  code: number;
  out: string;
} {
  try {
    const ran = Bun.spawnSync(argv, {
      env: withoutGitVars(),
      stderr: 'pipe',
      stdout: 'pipe',
      ...(stdin === undefined
        ? {}
        : {
            stdin: Buffer.from(stdin),
          }),
    });
    return {
      code: ran.exitCode,
      out: ran.stdout.toString(),
    };
  } catch (error) {
    return {
      code: -1,
      out: `\n${argv[0]} did not run: ${String(error)}`,
    };
  }
}

function keyInfo(key: string, curl: string): unknown {
  const ran = spawned(
    [
      curl,
      '-sS',
      '-H',
      '@-',
      '-w',
      '\n%{http_code}',
      `${usBase}/key`,
    ],
    `Authorization: Bearer ${key}\n`,
  );
  const cut = ran.out.lastIndexOf('\n');
  const status = ran.out.slice(cut + 1);
  if (ran.code === -1) {
    return status;
  }
  if (ran.code !== 0 || !status.startsWith('2')) {
    return `OpenRouter answered ${status} for the key`;
  }
  const body = parseJson(ran.out.slice(0, cut), 'the OpenRouter key');
  return isRecord(body) && isRecord(body.data) ? body.data : {};
}

export function keyProblem(bins: KeyBins = {}): string | undefined {
  const printed = spawned([
    bins.pi ?? 'pi',
    'auth',
    'print-api-key',
    '--provider',
    'openrouter',
  ]);
  const key = printed.out.trim();
  if (printed.code === -1) {
    return key;
  }
  if (printed.code !== 0 || key === '') {
    return 'pi has no OpenRouter key: pi auth login openrouter --no-browser';
  }
  const info = keyInfo(key, bins.curl ?? 'curl');
  if (typeof info === 'string') {
    return info;
  }
  const { limit, limit_remaining: left } = isRecord(info) ? info : {};
  if (typeof limit !== 'number') {
    return 'the OpenRouter key has no spending limit; set one on its page';
  }
  if (typeof left !== 'number' || left <= 0) {
    return keySpent;
  }
  return undefined;
}
