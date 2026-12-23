// Document numbers (`PREFIX-YEAR-NNN`, e.g. INV-2026-014). Pure, so the server allocators and their
// tests share one reading of a series without importing Prisma.

/** The highest sequence number in `numbers` that matches `PREFIX-YEAR-NNN`, or 0. */
export function highestInSeries(numbers: (string | null)[], prefix: string, year: number): number {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped}-${year}-(\\d+)$`);
  let max = 0;
  for (const n of numbers) {
    const m = n ? re.exec(n) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}
