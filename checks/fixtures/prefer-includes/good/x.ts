export function a(x: string, y: string): boolean {
  return x === 'a' || y === 'b';
}
export function b(x: string): boolean {
  return ['a', 'b'].includes(x) || x === 'c';
}
export function c(x: string): boolean {
  return x === 'a' && x !== 'b';
}
