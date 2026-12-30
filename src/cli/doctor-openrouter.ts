import { routingFix, routingProblem } from '../advise/index.ts';
import type { Models } from '../machine/index.ts';

type Checks = {
  keyProblem: () => string | undefined;
  piModels: () => unknown;
};

function isGuarded([role, model]: [
  string,
  string,
]): boolean {
  return role === 'advise' || model.startsWith('openrouter/');
}

export function openRouterFindings(
  checks: Checks,
  models: Models,
): {
  fix: string;
  isOk: boolean;
  name: string;
}[] {
  const guarded = Object.entries(models).filter(isGuarded);
  const routes = guarded.map(([role, model]) => {
    const problem = routingProblem(checks.piModels(), model);
    return {
      fix: `${problem}; pi's models.json needs ${routingFix}`,
      isOk: problem === undefined,
      name: `${role} model stays in the US, kept by no one`,
    };
  });
  if (!guarded.some(([, model]) => model.startsWith('openrouter/'))) {
    return routes;
  }
  const key = checks.keyProblem();
  return [
    ...routes,
    {
      fix: key ?? '',
      isOk: key === undefined,
      name: 'OpenRouter key has a spending limit, not spent',
    },
  ];
}
