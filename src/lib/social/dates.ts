/** Which days new posts go on (§444). Dates are "YYYY-MM-DD" in the person's own calendar. */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The next `count` posting days after `today` with nothing planned on them. No posting days set
 * means every weekday. Noon, so a clock change never moves a date.
 */
export function nextPostingDates(today: string, days: readonly number[], taken: readonly (string | null)[], count: number): string[] {
  const on = days.length ? days : [1, 2, 3, 4, 5];
  const busy = new Set(taken);
  const d = new Date(`${today}T12:00:00`);
  const out: string[] = [];
  for (let i = 0; i < 730 && out.length < count; i++) {
    d.setDate(d.getDate() + 1);
    const s = iso(d);
    if (on.includes(d.getDay()) && !busy.has(s)) out.push(s);
  }
  return out;
}
