export function count(rows: number[], cap: number): number {
  let acc = 0;
  for (const n of rows) {
    if (n > cap) {
      continue;
    }
    acc += n * 3;
  }
  const part = acc / 3;
  return part;
}
