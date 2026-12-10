export function total(n: number): number {
  const x = n + 1;
  return x;
}

export const doubled = (v: number): number => v * 2;

export function first(items: string[]): string {
  for (const s of items) {
    return s;
  }
  return '';
}

export function pair({ a }: { a: number }): number {
  const [d] = [a];
  return d;
}

export function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('bad', { cause: e });
  }
}

export type Append = (e: string) => void;

export function counted(size: number): number {
  let i = 0;
  for (let n = 0; n < size; n += 1) {
    i += n;
  }
  return i;
}

export function lone(): number {
  const a = 1;
  return a;
}

export function noPair(b: number, c: number): number {
  return b + c;
}

export type Place = {
  t: string;
};

export class Box {
  w = 1;
}

export interface Shape {
  n(): number;
}
