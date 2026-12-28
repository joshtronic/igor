import { isRecord } from '../json/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type Family = {
  base: string;
  branch: string;
  merges: string[];
  parent: number;
  slice: number | null;
  trim?: boolean;
};

export function familyOf(value: unknown): Family | undefined {
  if (!isRecord(value) || typeof value.parent !== 'number') {
    return undefined;
  }
  const { base, branch, merges, slice } = value;
  const isNamed = typeof base === 'string' && typeof branch === 'string';
  const isSlice = slice === null || typeof slice === 'number';
  const isList =
    Array.isArray(merges) && merges.every((m) => typeof m === 'string');
  return isNamed && isSlice && isList
    ? {
        base,
        branch,
        merges,
        slice,
        parent: value.parent,
        ...(value.trim === true
          ? {
              trim: true,
            }
          : {}),
      }
    : undefined;
}

export function startOf(step: unknown, workflow: Workflow): string | undefined {
  if (step === undefined) {
    return workflow.first;
  }
  return typeof step === 'string' && workflow.steps.some((s) => s.name === step)
    ? step
    : undefined;
}
