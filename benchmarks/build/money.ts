export function total(
  lines: readonly {
    cents: number;
    discount: number;
  }[],
): number {
  const units = lines.reduce(
    (sum, { cents, discount }) => sum + cents * (10_000 - discount),
    0,
  );
  return Math.round(units / 10_000);
}
