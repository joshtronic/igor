export function total(list: number[], limit: number): number {
  let sum = 0;
  for (const n of list) {
    if (n > limit) {
      continue;
    }
    sum += n * 2;
  }
  const half = sum / 2;
  return half;
}
