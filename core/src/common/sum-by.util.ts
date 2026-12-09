export function sumBy<T>(rows: T[], f: (row: T) => number): number {
  return rows.reduce((acc, r) => acc + f(r), 0);
}

// A target/budget-shaped field only sums the rows that actually have one
// set (null doesn't contribute 0) — stays null if every row is null.
export function sumByNullable<T>(
  rows: T[],
  f: (row: T) => number | null,
): number | null {
  return rows.reduce((acc: number | null, r) => {
    const v = f(r);
    if (v === null) return acc;
    return (acc ?? 0) + v;
  }, null);
}
