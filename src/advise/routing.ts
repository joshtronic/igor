import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';

export const usBase = 'https://us.openrouter.ai/api/v1';

export const routing = {
  allow_fallbacks: false,
  data_collection: 'deny',
  zdr: true,
};

export const routingFix = JSON.stringify({
  providers: {
    openrouter: {
      baseUrl: usBase,
      compat: {
        openRouterRouting: routing,
      },
    },
  },
});

export function piModelsConfig(
  dir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'),
): unknown {
  const file = join(dir, 'models.json');
  return existsSync(file)
    ? parseJson(readFileSync(file, 'utf8'), file)
    : undefined;
}

function field(value: unknown, ...path: string[]): unknown {
  return path.reduce<unknown>(
    (at, key) => (isRecord(at) ? at[key] : undefined),
    value,
  );
}

function routingGaps(value: unknown): string[] {
  return Object.entries(routing)
    .filter(([key, want]) => field(value, key) !== want)
    .map(([key, want]) => `${key} ${JSON.stringify(want)}`);
}

export function routingProblem(
  config: unknown,
  model: string,
): string | undefined {
  const [provider, ...rest] = model.split('/');
  if (provider !== 'openrouter') {
    return `the advise model must be an openrouter one, not ${model}`;
  }
  const openrouter = field(config, 'providers', 'openrouter');
  if (field(openrouter, 'baseUrl') !== usBase) {
    return `pi's models.json must send openrouter to ${usBase}`;
  }
  const own = field(
    openrouter,
    'modelOverrides',
    rest.join('/'),
    'compat',
    'openRouterRouting',
  );
  const shared = field(openrouter, 'compat', 'openRouterRouting');
  const gaps = routingGaps({
    ...(isRecord(shared) ? shared : {}),
    ...(isRecord(own) ? own : {}),
  });
  return gaps.length === 0
    ? undefined
    : `openrouter's openRouterRouting needs ${gaps.join(', ')}`;
}
