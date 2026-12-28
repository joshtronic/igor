import { diffRows } from './run.ts';

export function addedLines(
  repo: string,
  base: string,
  branch: string,
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  let lines: number[] = [];
  for (const [row = ''] of diffRows(repo, '-U0', `${base}...${branch}`)) {
    if (row.startsWith('+++ b/')) {
      lines = [];
      out.set(row.slice(6), lines);
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
    const start = Number(hunk?.[1]);
    const count = Number(hunk?.[2] ?? 1);
    for (let i = 0; hunk && i < count; i += 1) {
      lines.push(start + i);
    }
  }
  return out;
}
