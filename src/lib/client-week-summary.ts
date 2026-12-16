/**
 * Dispatch's Friday summary for each client (§395), the pure half. The cron lives in
 * `src/server/client-week-summary.ts`.
 *
 * Every Friday at 4pm UK, each active client gets two or three plain sentences about what was
 * FINISHED that week: top-level board tasks marked done Monday to Friday, nothing else. Not in
 * flight, not planned, not blocked, not subtasks. It shows on the summary board only and is never
 * sent to the client.
 *
 * Kept cheap on purpose: the model sees task titles only (no descriptions, comments or names),
 * at most `MAX_TITLES` of them, in one light-tier call per client per week, and a client with
 * nothing finished gets no call at all.
 */

export const LONDON = "Europe/London";
/** The hour (UK) the summary is written on a Friday. */
export const SUMMARY_HOUR = 16;
/** Titles sent to the model, at most. A busier week is summarised from the first this many. */
export const MAX_TITLES = 40;
/** A title is cut to this many characters before it is sent. */
export const MAX_TITLE_CHARS = 120;
/** The summary is cut to this many characters if the model runs long. */
export const MAX_SUMMARY_CHARS = 420;

interface LondonParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function londonParts(now: Date): LondonParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

/**
 * True on a Friday during the 4pm hour in the UK, whatever the clocks are doing. The crontab
 * runs the job at 15:00 and 16:00 UTC on Fridays and this decides which of the two is 4pm here
 * (16:00 UTC in winter, 15:00 UTC in summer).
 */
export function isSummaryTime(now: Date): boolean {
  const p = londonParts(now);
  return p.weekday === 5 && p.hour === SUMMARY_HOUR;
}

/**
 * The working week `now` is in, in the UK: from Monday 00:00 to `now`. `key` is the Monday's
 * date (yyyy-mm-dd), which a client's summary is stamped with so a week is written once.
 *
 * Clocks change on a Sunday, so the offset at `now` is the offset since Monday.
 */
export function ukWeek(now: Date): { start: Date; key: string } {
  const p = londonParts(now);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds());
  const offset = wallAsUtc - now.getTime();
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - (p.weekday - 1)));
  const key = monday.toISOString().slice(0, 10);
  return { start: new Date(monday.getTime() - offset), key };
}

export const WEEK_SUMMARY_SYSTEM = `You write a short weekly summary of a software project for the agency's own team.

You get the client's name and the titles of the tasks the developers FINISHED this week.

Write two or three sentences of plain English, 60 words at most:
- Say what got done, grouped into themes where titles belong together. Don't list every title.
- Plain words a non-developer understands. No ticket numbers, code names, file names or jargon.
- Only what the titles say. Don't guess at impact, quality, dates, what's next or who did it.
- No greeting, no headings, no bullet points, no quotation marks.

Reply with the summary text only.`;

/** The user message: the client and the finished titles, cleaned and capped. */
export function weekSummaryPrompt(clientName: string, titles: readonly string[]): string {
  const clean = titles
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAX_TITLES)
    .map((t) => (t.length > MAX_TITLE_CHARS ? `${t.slice(0, MAX_TITLE_CHARS - 1)}…` : t));
  const more = titles.length > clean.length ? `\n(and ${titles.length - clean.length} more)` : "";
  return `Client: ${clientName}\nFinished this week (${titles.length}):\n${clean.map((t) => `- ${t}`).join("\n")}${more}`;
}

/**
 * The model's reply, made safe to show: one paragraph, no wrapping quotes or bullets, and no
 * longer than MAX_SUMMARY_CHARS (cut at a sentence if it can be). Null when nothing usable is left.
 */
export function cleanWeekSummary(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const unquote = (t: string) => t.trim().replace(/^["'“‘]+|["'”’]+$/g, "").trim();
  let text = unquote(raw)
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  text = unquote(text);
  if (!text) return null;
  if (text.length > MAX_SUMMARY_CHARS) {
    const cut = text.slice(0, MAX_SUMMARY_CHARS);
    const lastStop = cut.lastIndexOf(". ");
    text = lastStop > 80 ? cut.slice(0, lastStop + 1) : `${cut.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
  }
  return text;
}
