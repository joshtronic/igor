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
