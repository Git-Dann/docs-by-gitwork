/**
 * How My work says a day and a time (§290), shared by the list, the Board and the quick add's
 * hints so they never disagree. Pure, and tested.
 */

import { addDays } from "./quick-add";

/** "Fri 11 Dec", and "Today" / "Tomorrow" / "Yesterday" when it is. */
export function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return "Today";
  if (ymd === addDays(today, 1)) return "Tomorrow";
  if (ymd === addDays(today, -1)) return "Yesterday";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** "15:00" → "3pm", "09:30" → "9:30am", "00:00" → "12am". */
export function timeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, "0")}${suffix}` : `${h12}${suffix}`;
}

/** The Monday after today, or a week on if today is a Monday: the day picker's "Next week". */
export function nextMonday(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(today, (8 - dow) % 7 || 7);
}
