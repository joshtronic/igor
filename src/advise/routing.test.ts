import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import {
  piModelsConfig,
  routing,
  routingFix,
  routingProblem,
  usBase,
} from './index.ts';

const model = 'openrouter/deepseek/deepseek-v4.1-flash';

const good = parseJson(routingFix, 'the fix');

test('the advisor runs only on OpenRouter in the US, kept by no one', () => {
  expect(routingProblem(good, model)).toBeUndefined();
  expect(routingProblem(good, 'openai-codex/gpt-5.5')).toBe(
    'the advise model must be an openrouter one, not openai-codex/gpt-5.5',
  );
  expect(routingProblem(undefined, model)).toBe(
    `pi's models.json must send openrouter to ${usBase}`,
  );
  expect(
    routingProblem(
      {
        providers: {
          openrouter: {
            baseUrl: usBase,
          },
        },
      },
      model,
    ),
  ).toBe(
    "openrouter's openRouterRouting needs allow_fallbacks false, "
      + 'data_collection "deny", zdr true',
  );
});

test("a model's own routing cannot loosen the provider's", () => {
  const loosened = {
    providers: {
      openrouter: {
        baseUrl: usBase,
        compat: {
          openRouterRouting: routing,
        },
        modelOverrides: {
          'deepseek/deepseek-v4.1-flash': {
            compat: {
              openRouterRouting: {
                allow_fallbacks: true,
              },
            },
          },
        },
      },
    },
  };
  expect(routingProblem(loosened, model)).toBe(
    "openrouter's openRouterRouting needs allow_fallbacks false",
  );
});

test("pi's models.json is read from its agent folder, if it has one", () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-pi-'));
  expect(piModelsConfig(dir)).toBeUndefined();
  writeFileSync(join(dir, 'models.json'), routingFix);
  expect(piModelsConfig(dir)).toEqual(good);
});
