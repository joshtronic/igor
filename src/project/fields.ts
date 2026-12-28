import { isRecord } from '../json/index.ts';

export type Visual = {
  pages: string[];
  url: string;
};

type Need = <T>(value: T | undefined, field: string) => T;

export function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((x) => typeof x === 'string')
    ? value
    : undefined;
}

export function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function visualOf(value: unknown): Visual | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const pages = strings(value.pages);
  const url = nonEmpty(value.url);
  return pages && pages.length > 0 && url !== undefined
    ? {
        pages,
        url,
      }
    : undefined;
}

export function optionals(
  data: Record<string, unknown>,
  need: Need,
): {
  coverage?: string;
  visual?: Visual;
} {
  return {
    ...(data.coverage === undefined
      ? {}
      : {
          coverage: need(nonEmpty(data.coverage), 'coverage'),
        }),
    ...(data.visual === undefined
      ? {}
      : {
          visual: need(visualOf(data.visual), 'visual'),
        }),
  };
}
