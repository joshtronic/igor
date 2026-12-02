export function numeric(value: unknown): value is number {
  return typeof value === 'number';
}
