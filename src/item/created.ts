import { isRecord } from '../json/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type Family = {
  base: string;
  branch: string;
  merges: string[];
  parent: number;
  slice: number | null;
};

export function familyOf(v: unknown): Family | undefined {
  if (!isRecord(v) || typeof v.parent !== 'number') {
    return undefined;
  }
  const { base, branch, merges, slice } = v;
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
        parent: v.parent,
      }
    : undefined;
}

export function startOf(step: unknown, w: Workflow): string | undefined {
  if (step === undefined) {
    return w.first;
  }
  return typeof step === 'string' && w.steps.some((s) => s.name === step)
    ? step
    : undefined;
}
