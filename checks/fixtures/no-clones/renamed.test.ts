export function grade(marks: number[], top: number): number {
  let points = 0;
  for (const n of marks) {
    if (n > top) {
      continue;
    }
    points += n * 2;
  }
  const mean = points / 2;
  return mean;
}
