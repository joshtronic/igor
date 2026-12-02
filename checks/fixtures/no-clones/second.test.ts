export function score(items: number[], most: number): number {
  let tally = 0;
  for (const n of items) {
    if (n > most) {
      continue;
    }
    tally += n * 2;
  }
  const share = tally / 2;
  return share;
}
