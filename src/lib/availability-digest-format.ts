// The words of the morning "who's off" Slack post (src/server/availability-digest.ts).
// Pure: no database, no Slack, so every wording rule here is tested.
//
// What the post has to make obvious, because people misread the old one:
//   - which week or day it is about, and that it comes from approved leave in Backstage
//     (not from anyone's calendar);
//   - the exact day(s) each person is off, written once ("Wed 11 Nov", never "11 Nov–11 Nov");
//   - whether it is a half day ("½ day"), so a half day doesn't read as a whole one;
//   - when they're back, for anything longer than a half day.
//
// ⚠️ It never says what kind of leave it is, for anyone (Dan, 24 Dec 2026). Naming only holidays
// would give the rest away, so the type isn't even passed in.

import { slackEscape } from "@/lib/wiki-mentions";

export type DigestMode = "daily" | "weekly";

export interface DigestLeave {
  /** Whose it is. Two people can share a name. */
  personId: string;
  name: string;
  startDate: Date;
  endDate: Date;
  halfDayStart: boolean;
  halfDayEnd: boolean;
}

const DAY = 86_400_000;

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function addDays(d: Date, n: number): Date {
  return new Date(utcDay(d).getTime() + n * DAY);
}
function isWeekend(d: Date): boolean {
  const w = d.getUTCDay();
  return w === 0 || w === 6;
}
function sameDay(a: Date, b: Date): boolean {
  return utcDay(a).getTime() === utcDay(b).getTime();
}

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

/** "Wed 11 Nov" (adds the year only when it isn't `yearOf`'s). */
export function dayLabel(d: Date, yearOf?: Date): string {
  const base = `${WEEKDAY.format(d)} ${d.getUTCDate()} ${MONTH.format(d)}`;
  return yearOf && yearOf.getUTCFullYear() !== d.getUTCFullYear() ? `${base} ${d.getUTCFullYear()}` : base;
}

/** One day once; a range without repeating a shared month: "Mon 9 – Fri 13 Nov", "Fri 30 Oct – Tue 3 Nov". */
export function rangeLabel(from: Date, to: Date, yearOf?: Date): string {
  if (sameDay(from, to)) return dayLabel(from, yearOf);
  const sameMonth =
    from.getUTCFullYear() === to.getUTCFullYear() && from.getUTCMonth() === to.getUTCMonth();
  const left = sameMonth ? `${WEEKDAY.format(from)} ${from.getUTCDate()}` : dayLabel(from, yearOf);
  return `${left} – ${dayLabel(to, yearOf)}`;
}

/** Monday (UTC) of the week holding `d`. */
export function mondayOf(d: Date): Date {
  return addDays(d, -((d.getUTCDay() + 6) % 7));
}

/** Whether nobody works that day. The caller passes one that knows its bank holidays; on its own
 *  this file only knows weekends. */
export type IsDayOff = (d: Date) => boolean;

/** First working day after `d`. */
export function nextWorkingDay(d: Date, isDayOff: IsDayOff = isWeekend): Date {
  let x = addDays(d, 1);
  while (isDayOff(x)) x = addDays(x, 1);
  return x;
}

/** Working days from `from` to `to`, both included. */
export function weekdaysBetween(from: Date, to: Date, isDayOff: IsDayOff = isWeekend): number {
  let n = 0;
  for (let x = utcDay(from); x.getTime() <= utcDay(to).getTime(); x = addDays(x, 1)) {
    if (!isDayOff(x)) n += 1;
  }
  return n;
}

function isSingleHalfDay(l: DigestLeave): boolean {
  return sameDay(l.startDate, l.endDate) && (l.halfDayStart || l.halfDayEnd);
}

/** The half days inside a longer booking, named: "½ day on Mon 9 Nov". */
function halfDayNotes(l: DigestLeave, yearOf: Date): string[] {
  if (sameDay(l.startDate, l.endDate)) return [];
  const out: string[] = [];
  if (l.halfDayStart) out.push(`½ day on ${dayLabel(l.startDate, yearOf)}`);
  if (l.halfDayEnd) out.push(`½ day on ${dayLabel(l.endDate, yearOf)}`);
  return out;
}

/** One person's line in the weekly round-up. Names are escaped for mrkdwn (§430): a person
 *  sets their own display name, so "<!channel>" in it must not ping the channel. */
export function weeklyLine(l: DigestLeave, ref: Date, isDayOff: IsDayOff = isWeekend): string {
  const parts = [rangeLabel(l.startDate, l.endDate, ref)];
  if (isSingleHalfDay(l)) {
    parts.push("½ day");
  } else {
    parts.push(...halfDayNotes(l, ref), `back ${dayLabel(nextWorkingDay(l.endDate, isDayOff), ref)}`);
  }
  return `• *${slackEscape(l.name)}* — ${parts.join(" · ")}`;
}

/** One person's line in the daily post, about `today`. */
export function dailyLine(l: DigestLeave, today: Date, isDayOff: IsDayOff = isWeekend): string {
  const halfToday =
    (l.halfDayStart && sameDay(today, l.startDate)) || (l.halfDayEnd && sameDay(today, l.endDate));
  if (isSingleHalfDay(l)) return `• *${slackEscape(l.name)}* — ½ day`;

  const parts = halfToday ? ["½ day today"] : [];
  if (sameDay(today, l.endDate)) {
    parts.push(`last day, back ${dayLabel(nextWorkingDay(l.endDate, isDayOff), today)}`);
  } else {
    const left = weekdaysBetween(today, l.endDate, isDayOff);
    parts.push(`until ${dayLabel(l.endDate, today)}`, `back ${dayLabel(nextWorkingDay(l.endDate, isDayOff), today)}`);
    if (left > 1) parts.push(`${left} working days left`);
  }
  return `• *${slackEscape(l.name)}* — ${parts.join(" · ")}`;
}

/**
 * One person's bookings with no working day between them, as one break. Christmas is often booked
 * around the bank holidays (24 Dec, then 29 to 31 Dec), and on its own the first said "last day,
 * back Tue 29 Dec" to someone back on 4 January. A half day at the join is time in work, so it
 * keeps the two apart.
 */
export function joinBreaks(leave: DigestLeave[], isDayOff: IsDayOff = isWeekend): DigestLeave[] {
  const out: DigestLeave[] = [];
  const latest = new Map<string, DigestLeave>();
  for (const l of [...leave].sort((a, b) => a.startDate.getTime() - b.startDate.getTime())) {
    const prev = latest.get(l.personId);
    if (prev && !prev.halfDayEnd && !l.halfDayStart && !isSingleHalfDay(prev) && !isSingleHalfDay(l) && utcDay(l.startDate) <= nextWorkingDay(prev.endDate, isDayOff)) {
      if (l.endDate > prev.endDate) {
        prev.endDate = l.endDate;
        prev.halfDayEnd = l.halfDayEnd;
      }
      continue;
    }
    const own = { ...l };
    latest.set(l.personId, own);
    out.push(own);
  }
  return out;
}

/** The whole post, or null when nobody is off. `leave` is the approved leave ending on or after the
 *  day (or week) the post is about, later bookings included: they decide when someone is back. */
export function formatAvailabilityDigest(
  leave: DigestLeave[],
  mode: DigestMode,
  ref: Date,
  isDayOff: IsDayOff = isWeekend,
): string | null {
  const today = utcDay(ref);
  const lastDay = mode === "weekly" ? addDays(mondayOf(today), 4) : today;
  const off = joinBreaks(leave, isDayOff).filter((l) => utcDay(l.startDate) <= lastDay);
  if (off.length === 0) return null;
  const sorted = off.sort(
    (a, b) => a.startDate.getTime() - b.startDate.getTime() || a.name.localeCompare(b.name),
  );
  const people = new Set(sorted.map((l) => l.personId)).size;
  const count = `${people} ${people === 1 ? "person" : "people"}`;

  const heading =
    mode === "weekly"
      ? `*Who's off this week · ${rangeLabel(mondayOf(today), lastDay, today)}*`
      : `*Who's off today · ${dayLabel(today)}*`;
  const lines = sorted.map((l) => (mode === "weekly" ? weeklyLine(l, today, isDayOff) : dailyLine(l, today, isDayOff)));
  const footer =
    mode === "weekly"
      ? `_${count} off this week · approved leave in Foundry Backstage · a daily post follows Tue–Fri_`
      : `_${count} off today · approved leave in Foundry Backstage_`;

  return [heading, "", ...lines, "", footer].join("\n");
}
