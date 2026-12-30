import { expect, test } from 'bun:test';
import type { RunRequest } from '../engine/index.ts';
import { parseJson } from '../json/index.ts';
import { openRouterBins } from '../testing/index.ts';
import type { Guard } from './index.ts';
import { guardedEngine, openRouterProblem, routingFix } from './index.ts';

const limited = {
  limit: 5,
  limit_remaining: 2,
};

function guardOf(data: object, piModels: unknown): Guard {
  return {
    bins: openRouterBins('sk-or-test', data),
    piModels: () => piModels,
  };
}

const routed = parseJson(routingFix, 'routingFix');

const request: RunRequest = {
  allowHosts: [],
  brief: 'b',
  context: '',
  cwd: '.',
  logPath: 'run.jsonl',
  maxTurns: 1,
  schema: {},
  step: 'build',
  timeoutMs: 1_000,
};

function counted(): {
  engine: ReturnType<typeof guardedEngine>;
  runs: () => number;
} {
  let runs = 0;
  return {
    engine: guardedEngine(
      {
        name: 'pi',
        run: () => {
          runs += 1;
          return Promise.resolve({
            log: 'ran.jsonl',
            result: 'success',
          });
        },
      },
      guardOf(limited, routed),
    ),
    runs: () => runs,
  };
}

test('only openrouter models are guarded', () => {
  const guard = guardOf({}, undefined);
  expect(openRouterProblem(undefined, guard)).toBeUndefined();
  expect(openRouterProblem('openai-codex/gpt-5', guard)).toBeUndefined();
});

test('an openrouter model needs the routing, then a limited key', () => {
  const model = 'openrouter/deepseek/deepseek-v4';
  expect(openRouterProblem(model, guardOf(limited, {}))).toBe(
    "pi's models.json must send openrouter to https://us.openrouter.ai/api/v1",
  );
  expect(openRouterProblem(model, guardOf({}, routed))).toBe(
    'the OpenRouter key has no spending limit; set one on its page',
  );
  expect(openRouterProblem(model, guardOf(limited, routed))).toBeUndefined();
});

test('a guarded run never starts on a bad openrouter setup', async () => {
  const { engine, runs } = counted();
  const bad = guardedEngine(engine, guardOf({}, routed));
  expect(
    await bad.run({
      ...request,
      model: 'openrouter/deepseek/deepseek-v4',
    }),
  ).toEqual({
    log: 'run.jsonl',
    reason: 'the OpenRouter key has no spending limit; set one on its page',
    result: 'auth_failed',
  });
  expect(runs()).toBe(0);
});

test('a spent key waits like a usage limit', async () => {
  const { engine } = counted();
  const spent = guardedEngine(
    engine,
    guardOf(
      {
        limit: 5,
        limit_remaining: 0,
      },
      routed,
    ),
  );
  const ran = await spent.run({
    ...request,
    model: 'openrouter/deepseek/deepseek-v4',
  });
  expect(ran.result).toBe('usage_limit');
});

test('a routed, limited or non-openrouter model runs', async () => {
  const { engine, runs } = counted();
  await engine.run(request);
  await engine.run({
    ...request,
    model: 'openrouter/deepseek/deepseek-v4',
  });
  expect(runs()).toBe(2);
});
