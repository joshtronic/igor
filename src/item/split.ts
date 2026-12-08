import { isRecord } from '../json/index.ts';

export type Slice = {
  files: string[];
  spec: Record<string, unknown>;
  title: string;
};

function sliceOf(v: unknown): Slice[] {
  if (!(isRecord(v) && isRecord(v.spec) && typeof v.title === 'string')) {
    return [];
  }
  const files = Array.isArray(v.files) ? v.files.map(String) : [];
  return [
    {
      files,
      spec: {
        ...v.spec,
        files,
      },
      title: v.title,
    },
  ];
}

export function slicesOf(spec: unknown): Slice[] {
  return isRecord(spec) && Array.isArray(spec.slices)
    ? spec.slices.flatMap(sliceOf)
    : [];
}
