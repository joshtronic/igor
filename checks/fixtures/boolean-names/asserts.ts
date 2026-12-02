export function numberOnly(value: unknown): asserts value is number {
  if (typeof value !== 'number') {
    throw new TypeError('not a number');
  }
}
