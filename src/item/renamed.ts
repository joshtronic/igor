import type { Workflow } from '../workflow/index.ts';
import { currentName } from '../workflow/index.ts';

const stepKeys = [
  'from',
  'step',
  'to',
];

export function renamed(
  data: Record<string, unknown>,
  workflow: Workflow,
): Record<string, unknown> {
  const names = Object.entries(data).map(([key, value]) => [
    key,
    stepKeys.includes(key) && typeof value === 'string'
      ? currentName(workflow, value)
      : value,
  ]);
  return Object.fromEntries(names);
}
