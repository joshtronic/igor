import { expect, test } from 'bun:test';
import { routingFix, usBase } from '../advise/index.ts';
import { parseJson } from '../json/index.ts';
import { openRouterFindings } from './doctor-openrouter.ts';

const routed = parseJson(routingFix, 'routingFix');

function said(
  models: Record<string, string>,
  piModels: unknown,
  key?: string,
): string[] {
  return openRouterFindings(
    {
      keyProblem: () => key,
      piModels: () => piModels,
    },
    models,
  ).map((found) => `${found.name}: ${found.isOk ? 'ok' : found.fix}`);
}

test('only openrouter models and the advisor are checked', () => {
  expect(
    said(
      {
        build: 'openai-codex/gpt-5',
      },
      undefined,
    ),
  ).toEqual([]);
  expect(
    said(
      {
        advise: 'openai-codex/gpt-5',
      },
      routed,
    ),
  ).toEqual([
    'advise model stays in the US, kept by no one: the advise model must '
      + 'be an openrouter one, not openai-codex/gpt-5; '
      + `pi's models.json needs ${routingFix}`,
  ]);
});

test('each openrouter role is routed, and the key checked once', () => {
  const model = 'openrouter/deepseek/deepseek-v4';
  expect(
    said(
      {
        build: model,
        review: model,
      },
      routed,
      'the OpenRouter key has spent its limit',
    ),
  ).toEqual([
    'build model stays in the US, kept by no one: ok',
    'review model stays in the US, kept by no one: ok',
    'OpenRouter key has a spending limit, not spent: '
      + 'the OpenRouter key has spent its limit',
  ]);
  expect(
    said(
      {
        session: model,
      },
      {},
    ),
  ).toEqual([
    'session model stays in the US, kept by no one: '
      + `pi's models.json must send openrouter to ${usBase}; `
      + `pi's models.json needs ${routingFix}`,
    'OpenRouter key has a spending limit, not spent: ok',
  ]);
});
