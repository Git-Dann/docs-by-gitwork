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

export type DueState = "none" | "late" | "today" | "ahead";

/** A post's day in the words someone would use: "Today", "Tomorrow", "Was due Tue 5 Jan". */
export function dueWords(date: string | null, today: string): { label: string; state: DueState } {
  if (!date) return { label: "No day yet", state: "none" };
  if (date === today) return { label: "Today", state: "today" };
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
  if (date < today) return { label: `Was due ${day}`, state: "late" };
  const next = new Date(`${today}T12:00:00`);
  next.setDate(next.getDate() + 1);
  return { label: date === iso(next) ? "Tomorrow" : day, state: "ahead" };
}

/**
 * The one post to put in front of someone: today's; else the one they missed most recently; else
 * the next one coming; else anything with no day. Never a posted one.
 */
export function nextUp<T extends { date: string | null; postedAt: string | null }>(posts: readonly T[], today: string): T | null {
  const open = posts.filter((p) => !p.postedAt);
  const dated = open.filter((p) => p.date).sort((a, b) => a.date!.localeCompare(b.date!));
  return dated.find((p) => p.date === today) ?? dated.filter((p) => p.date! < today).at(-1) ?? dated.find((p) => p.date! > today) ?? open[0] ?? null;
}
