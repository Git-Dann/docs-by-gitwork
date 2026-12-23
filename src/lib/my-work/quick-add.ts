/**
 * My work's quick add (§282): one line of plain text in, a title plus a day, a time and a list
 * out. "Call Harry fri 3pm #Hiring" → title "Call Harry", Friday, 15:00, the Hiring list.
 *
 * Pure, so it is tested on its own and the client and the drawer share it. Dates are calendar
 * days ("YYYY-MM-DD") in the person's own timezone: the caller passes today's date, nothing here
 * reads a clock.
 *
 * Understood, anywhere in the line:
 *   today · tod · tomorrow · tmr · tmrw · next week (the coming Monday)
 *   mon…sun / monday…sunday (the next one, today if it is that day)
 *   12 dec · dec 12 · 12 december (this year, or next if it has passed)
 *   3pm · 3:30pm · 15:00 · at 9am (a time with no day means today)
 *   #List (one of your lists, matched by name, ignoring case and spaces)
 * Anything not understood stays in the title.
 */

export interface QuickAddList {
  id: string;
  name: string;
}

export interface QuickAddResult {
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  listId: string | null;
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(ymd: string, n: number): string {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return toYmd(d);
}

/** 0 = Sunday … 6 = Saturday, for a calendar day. */
export function weekdayOf(ymd: string): number {
  return parseYmd(ymd).getUTCDay();
}

/** The words that name a month, whole: matching the first three letters read "3 marketing" as 3 March. */
const MONTH_WORDS: Record<string, number> = Object.fromEntries([
  ...MONTHS.flatMap((m, i) => [
    [m, i],
    [m.slice(0, 3), i],
  ]),
  ["sept", 8],
]);

function monthIndex(word: string): number {
  return MONTH_WORDS[word.toLowerCase()] ?? -1;
}

/** The words that name a weekday: the full name, its three letters, and the common longer cuts. */
const DAY_WORDS: Record<string, number> = Object.fromEntries([
  ...DAYS.flatMap((d, i) => [
    [d, i],
    [d.slice(0, 3), i],
  ]),
  ["tues", 2],
  ["weds", 3],
  ["thur", 4],
  ["thurs", 4],
]);

function dayIndex(word: string): number {
  return DAY_WORDS[word.toLowerCase()] ?? -1;
}

function dateFor(day: number, month: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const candidate = new Date(Date.UTC(year, month, day));
  // Reject 31 feb and friends: Date rolls them into the next month.
  if (candidate.getUTCMonth() !== month || candidate.getUTCDate() !== day) return null;
  const ymd = toYmd(candidate);
  if (ymd >= today) return ymd;
  // Next year's date must be real too: "29 feb" after this year's has passed rolls into
  // 1 March of a non-leap year otherwise (§430).
  const next = new Date(Date.UTC(year + 1, month, day));
  if (next.getUTCMonth() !== month || next.getUTCDate() !== day) return null;
  return toYmd(next);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** "3pm" → "15:00", "3:30pm" → "15:30", "15:00" → "15:00"; null if it isn't a time. */
export function parseTime(token: string): string | null {
  const t = token.toLowerCase();
  let m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/.exec(t);
  if (m) {
    let h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (h < 1 || h > 12 || min > 59) return null;
    if (m[3] === "pm" && h !== 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
    return `${pad(h)}:${pad(min)}`;
  }
  m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (m) return `${pad(Number(m[1]))}:${m[2]}`;
  return null;
}

function squash(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "");
}

export function parseQuickAdd(text: string, opts: { today: string; lists?: QuickAddList[] }): QuickAddResult {
  const { today } = opts;
  const lists = opts.lists ?? [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  const keep: boolean[] = words.map(() => true);
  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let listId: string | null = null;

  for (let i = 0; i < words.length; i++) {
    if (!keep[i]) continue;
    const w = words[i];
    const lw = w.toLowerCase();

    if (w.startsWith("#") && w.length > 1 && listId === null) {
      const want = squash(w.slice(1));
      const hit = lists.find((l) => squash(l.name) === want);
      if (hit) {
        listId = hit.id;
        keep[i] = false;
      }
      continue;
    }

    if (dueDate === null) {
      if (lw === "today" || lw === "tod") {
        dueDate = today;
        keep[i] = false;
        continue;
      }
      if (lw === "tomorrow" || lw === "tmr" || lw === "tmrw") {
        dueDate = addDays(today, 1);
        keep[i] = false;
        continue;
      }
      if (lw === "next" && words[i + 1]?.toLowerCase() === "week") {
        const wd = weekdayOf(today);
        dueDate = addDays(today, ((8 - wd) % 7) || 7);
        keep[i] = keep[i + 1] = false;
        continue;
      }
      const di = dayIndex(lw);
      if (di >= 0) {
        dueDate = addDays(today, (di - weekdayOf(today) + 7) % 7);
        keep[i] = false;
        if (i > 0 && keep[i - 1] && words[i - 1].toLowerCase() === "on") keep[i - 1] = false;
        continue;
      }
      // "12 dec" / "12 december"
      if (/^\d{1,2}$/.test(w) && words[i + 1] && monthIndex(words[i + 1]) >= 0 && /^[a-z]{3,9}$/i.test(words[i + 1])) {
        const d = dateFor(Number(w), monthIndex(words[i + 1]), today);
        if (d) {
          dueDate = d;
          keep[i] = keep[i + 1] = false;
          continue;
        }
      }
      // "dec 12"
      if (/^[a-z]{3,9}$/i.test(w) && monthIndex(w) >= 0 && words[i + 1] && /^\d{1,2}$/.test(words[i + 1])) {
        const d = dateFor(Number(words[i + 1]), monthIndex(w), today);
        if (d) {
          dueDate = d;
          keep[i] = keep[i + 1] = false;
          continue;
        }
      }
    }

    if (dueTime === null) {
      const t = parseTime(lw);
      if (t) {
        dueTime = t;
        keep[i] = false;
        if (i > 0 && keep[i - 1] && words[i - 1].toLowerCase() === "at") keep[i - 1] = false;
        continue;
      }
    }
  }

  if (dueTime && !dueDate) dueDate = today;
  const title = words.filter((_, i) => keep[i]).join(" ").trim();
  // Never lose what was typed: if everything was a date or a list, keep the words as the title.
  return { title: title || text.trim(), dueDate, dueTime, listId };
}
