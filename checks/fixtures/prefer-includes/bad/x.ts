export function a(x: string): boolean {
  return x === 'a' || x === 'b';
}
export function b(x: string): boolean {
  return x === 'a' || x.startsWith('c') || 'b' === x;
}
