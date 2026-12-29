export const dayMs = 24 * 60 * 60 * 1_000;

export function count(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function plural(value: number, word: string): string {
  return `${count(value)} ${word}${value === 1 ? '' : 's'}`;
}

export function percent(part: number, whole: number): string {
  return `${Math.round((part / whole) * 100)}%`;
}

export function duration(seconds: number): string {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function largestFirst(counts: Record<string, number>): [
  string,
  number,
][] {
  return Object.entries(counts).toSorted(([, a], [, b]) => b - a);
}
