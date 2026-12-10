export function total(count: number): number {
  const id = count + 1;
  return id;
}

export const sorted = [3, 1, 2].sort((a, b) => a - b);

export const mapped = ['a'].map(function (s) {
  return s.toUpperCase();
});

export const waited = new Promise<void>((r) => r());

export const pairs = Object.entries({ a: 1 }).map(([k, v]) => `${k}${v}`);

export function ignored(_: string, value: string): string {
  return value;
}

export function identity<T>(value: T): T {
  return value;
}

export function grid(size: number): number {
  let cells = 0;
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1) {
      for (let k = 0; k < size; k += 1) {
        cells += 1;
      }
    }
  }
  return cells;
}

export function byLength(a: string, b: string): number {
  return a.length - b.length;
}

export function chain(): number[] {
  const a = 1;
  const b = 2;
  const c = 3;
  return [a, b, c];
}

export function nested(pairs: number[]): number {
  let total = 0;
  pairs.forEach((a) => {
    for (const b of pairs) {
      total += a * b;
    }
  });
  return total;
}

export type Span = {
  a: number;
  b: number;
};

export const keys: Record<string, number> = { q: 1 };
